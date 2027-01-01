/**
 * Labels for IRI cells
 *
 * When "Labels" is on, IRI cells show a human-readable label instead of the
 * IRI. Labels are looked up lazily: a cell asks for the label of its IRI when
 * it is drawn (Tabulator only draws the rows in view), the IRIs asked for are
 * collected and fetched in batched background queries (`VALUES ?s { ... }`)
 * against the tab's endpoint. Labels are cached per endpoint and label
 * predicate list, for every table on the page.
 */

/**
 * Predicates tried, in order, for the label of an IRI. The same list as the
 * graph plugin's "Label from: Automatic".
 */
export const DEFAULT_LABEL_PREDICATES: string[] = [
  'http://www.w3.org/2000/01/rdf-schema#label',
  'http://www.w3.org/2004/02/skos/core#prefLabel',
  'http://purl.org/dc/terms/title',
  'http://purl.org/dc/elements/1.1/title',
  'http://schema.org/name',
  'https://schema.org/name',
  'http://xmlns.com/foaf/0.1/name',
  'http://www.w3.org/2004/02/skos/core#notation',
];

/** IRIs per background query. */
export const LABEL_BATCH_SIZE = 100;

/** Wait this long after the first request before sending a batch, so one redraw gives one query. */
const BATCH_DELAY_MS = 30;

/** Accept header of the label queries. */
const ACCEPT = 'application/sparql-results+json';

export interface LabelLiteral {
  value: string;
  lang?: string;
}

/** The browser's preferred languages, lower case, e.g. ["nl-be", "nl", "en"]. */
export function getBrowserLanguages(): string[] {
  if (typeof navigator === 'undefined') return [];
  const list = (navigator.languages && navigator.languages.length ? navigator.languages : [navigator.language]) || [];
  return list.filter(Boolean).map((l) => l.toLowerCase());
}

/**
 * Pick the literal that fits the preferred languages best: an exact or
 * primary-language match, then a literal without language, then English, then
 * the first one. (Same rule as the graph plugin.)
 */
export function pickLabel(literals: LabelLiteral[], languages: string[]): LabelLiteral | undefined {
  if (literals.length <= 1) return literals[0];
  for (const lang of languages) {
    const exact = literals.find((l) => (l.lang || '').toLowerCase() === lang);
    if (exact) return exact;
    const primary = lang.split('-')[0];
    const partial = literals.find((l) => (l.lang || '').toLowerCase().split('-')[0] === primary);
    if (partial) return partial;
  }
  return (
    literals.find((l) => !l.lang) ??
    literals.find((l) => (l.lang || '').toLowerCase().split('-')[0] === 'en') ??
    literals[0]
  );
}

/**
 * Whether an IRI can be written as `<iri>` in a query. IRIs with spaces,
 * quotes or angle brackets (which some endpoints return) would break the
 * query, so they get no label.
 */
export function isQueryableIri(iri: string): boolean {
  return iri.length > 0 && !/[\u0000-\u0020<>"{}|^`\\]/.test(iri);
}

/** The SELECT query that fetches the labels of `iris` by `predicates`. */
export function buildLabelQuery(iris: string[], predicates: string[]): string {
  const subjects = iris.map((iri) => `<${iri}>`).join(' ');
  const props = predicates.map((p) => `<${p}>`).join(' ');
  return `SELECT ?s ?p ?o WHERE { VALUES ?s { ${subjects} } VALUES ?p { ${props} } ?s ?p ?o . FILTER(isLiteral(?o)) }`;
}

interface LabelBinding {
  s?: { value: string };
  p?: { value: string };
  o?: { type?: string; value: string; 'xml:lang'?: string };
}

/**
 * Read the bindings of a label query answer: a fetch Response, a yasqe-style
 * `{ data }`, a JSON string or an already parsed SPARQL JSON result.
 */
export async function parseLabelResponse(response: unknown): Promise<LabelBinding[]> {
  if (!response) return [];
  let json: any = response;
  const res = response as any;
  if (typeof res.text === 'function') {
    json = JSON.parse(await res.text());
  } else if (typeof res.data === 'string') {
    json = JSON.parse(res.data);
  } else if (typeof response === 'string') {
    json = JSON.parse(response);
  } else if (res.data && typeof res.data === 'object') {
    json = res.data;
  }
  const bindings = json?.results?.bindings;
  return Array.isArray(bindings) ? bindings : [];
}

/**
 * Pick the label of each subject from the query bindings: the first predicate
 * in `predicates` the subject has wins, then the best language.
 */
export function labelsFromBindings(
  bindings: LabelBinding[],
  predicates: string[],
  languages: string[]
): Map<string, string> {
  const index = new Map<string, Map<string, LabelLiteral[]>>();
  for (const b of bindings) {
    const s = b.s?.value;
    const p = b.p?.value;
    const o = b.o;
    if (!s || !p || !o || (o.type && o.type !== 'literal' && o.type !== 'typed-literal')) continue;
    if (!o.value || !o.value.trim()) continue;
    if (!index.has(s)) index.set(s, new Map());
    const byPredicate = index.get(s)!;
    if (!byPredicate.has(p)) byPredicate.set(p, []);
    byPredicate.get(p)!.push({ value: o.value, lang: o['xml:lang'] });
  }

  const labels = new Map<string, string>();
  for (const [subject, byPredicate] of index) {
    for (const predicate of predicates) {
      const literals = byPredicate.get(predicate);
      const picked = literals?.length ? pickLabel(literals, languages) : undefined;
      if (picked) {
        labels.set(subject, picked.value.replace(/\s+/g, ' ').trim());
        break;
      }
    }
  }
  return labels;
}

/** Labels known per cache key (endpoint + predicates): IRI → label, or null when it has none. */
const sharedCache = new Map<string, Map<string, string | null>>();

/** Forget every cached label (for tests). */
export function clearLabelCache(): void {
  sharedCache.clear();
}

export interface LabelStoreOptions {
  /** Run a background query and resolve with its raw answer. */
  query: (query: string, accept: string, signal: AbortSignal) => Promise<unknown>;
  /** Called with the IRIs whose labels (or lack of one) became known. */
  onLabels: (iris: string[]) => void;
  languages?: string[];
  batchSize?: number;
}

/**
 * Looks up and caches the labels of IRIs. `label()` answers from the cache and
 * queues unknown IRIs for the next batch; `peek()` only answers from the cache.
 */
export class LabelStore {
  private options: LabelStoreOptions;
  private predicates: string[] = DEFAULT_LABEL_PREDICATES;
  private cache: Map<string, string | null> = new Map();
  private pending = new Set<string>();
  private inFlight = new Set<string>();
  private timer: ReturnType<typeof setTimeout> | null = null;
  private controller: AbortController | null = null;
  private warned = false;
  private failed = false;
  private languages: string[];

  constructor(options: LabelStoreOptions) {
    this.options = options;
    this.languages = options.languages ?? getBrowserLanguages();
  }

  /**
   * Set the endpoint and the label predicates. Labels fetched for another
   * endpoint or other predicates are not used.
   */
  configure(endpoint: string, predicates: string[]): void {
    // A predicate that can't be written as `<iri>` would break the query
    const valid = predicates.filter(isQueryableIri);
    const list = valid.length ? valid : DEFAULT_LABEL_PREDICATES;
    const key = `${endpoint}\n${list.join(' ')}`;
    let cache = sharedCache.get(key);
    if (!cache) {
      cache = new Map();
      sharedCache.set(key, cache);
    }
    if (cache === this.cache && list === this.predicates) return;
    if (cache !== this.cache) this.cancel();
    this.cache = cache;
    this.predicates = list;
  }

  /** The label of `iri`, or undefined; an unknown IRI is fetched with the next batch. */
  label(iri: string): string | undefined {
    const known = this.cache.get(iri);
    if (known !== undefined) return known ?? undefined;
    if (this.failed) return undefined;
    if (!isQueryableIri(iri)) {
      this.cache.set(iri, null);
      return undefined;
    }
    if (!this.inFlight.has(iri)) {
      this.pending.add(iri);
      this.schedule();
    }
    return undefined;
  }

  /** The cached label of `iri`, without fetching it. */
  peek(iri: string): string | undefined {
    return this.cache.get(iri) ?? undefined;
  }

  /** Whether the label of `iri` is known (found, or known to be missing). */
  isKnown(iri: string): boolean {
    return this.cache.has(iri);
  }

  /** Stop the running and queued lookups (e.g. when labels are switched off). */
  cancel(): void {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    this.controller?.abort();
    this.controller = null;
    this.pending.clear();
    this.inFlight.clear();
  }

  private schedule(): void {
    if (this.timer) return;
    this.timer = setTimeout(() => {
      this.timer = null;
      void this.flush();
    }, BATCH_DELAY_MS);
  }

  private async flush(): Promise<void> {
    if (this.pending.size === 0) return;
    const iris = Array.from(this.pending);
    this.pending.clear();
    iris.forEach((iri) => this.inFlight.add(iri));

    if (!this.controller) this.controller = new AbortController();
    const controller = this.controller;
    const cache = this.cache;
    const predicates = this.predicates;
    const size = this.options.batchSize ?? LABEL_BATCH_SIZE;

    for (let i = 0; i < iris.length; i += size) {
      const batch = iris.slice(i, i + size);
      let labels: Map<string, string>;
      try {
        const response = await this.options.query(buildLabelQuery(batch, predicates), ACCEPT, controller.signal);
        if (controller.signal.aborted) return;
        labels = labelsFromBindings(await parseLabelResponse(response), predicates, this.languages);
      } catch (error: any) {
        if (controller.signal.aborted || error?.name === 'AbortError') return;
        // One failing lookup (no endpoint, CORS, a query the endpoint refuses)
        // will fail again: stop asking until the table is drawn again. Nothing
        // is cached, so a later draw tries again.
        this.failed = true;
        if (!this.warned) {
          this.warned = true;
          console.warn('yasgui-table-plugin: could not fetch labels', error);
        }
        iris.slice(i).forEach((iri) => this.inFlight.delete(iri));
        this.options.onLabels(iris.slice(i));
        return;
      }
      if (controller.signal.aborted) return;
      for (const iri of batch) {
        cache.set(iri, labels.get(iri) ?? null);
        this.inFlight.delete(iri);
      }
      this.options.onLabels(batch);
    }
  }

  /** Try again after a failure (a new draw). */
  resetFailure(): void {
    this.failed = false;
  }
}
