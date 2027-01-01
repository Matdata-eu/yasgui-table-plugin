/**
 * Labels for IRI cells: query, parsing, language choice and the batched store.
 */

import {
  LabelStore,
  buildLabelQuery,
  clearLabelCache,
  isQueryableIri,
  labelsFromBindings,
  parseLabelResponse,
  pickLabel,
  DEFAULT_LABEL_PREDICATES,
} from '../../../src/features/labels';

const RDFS_LABEL = 'http://www.w3.org/2000/01/rdf-schema#label';
const SKOS_PREF = 'http://www.w3.org/2004/02/skos/core#prefLabel';

function sparqlJson(rows: Array<[string, string, string, string?]>): string {
  return JSON.stringify({
    head: { vars: ['s', 'p', 'o'] },
    results: {
      bindings: rows.map(([s, p, o, lang]) => ({
        s: { type: 'uri', value: s },
        p: { type: 'uri', value: p },
        o: lang ? { type: 'literal', value: o, 'xml:lang': lang } : { type: 'literal', value: o },
      })),
    },
  });
}

/** A fetch-like Response with the given body. */
function response(body: string): any {
  return { text: () => Promise.resolve(body) };
}

const flush = () => new Promise((resolve) => setTimeout(resolve, 60));

beforeEach(() => clearLabelCache());

describe('pickLabel', () => {
  const literals = [
    { value: 'Gare', lang: 'fr' },
    { value: 'Station', lang: 'en' },
    { value: 'Station (nl)', lang: 'nl' },
  ];

  it('prefers the browser language, also by primary language', () => {
    expect(pickLabel(literals, ['nl-be', 'en'])?.value).toBe('Station (nl)');
    expect(pickLabel(literals, ['fr'])?.value).toBe('Gare');
  });

  it('falls back to a label without language, then English, then the first', () => {
    expect(pickLabel([...literals, { value: 'plain' }], ['de'])?.value).toBe('plain');
    expect(pickLabel(literals, ['de'])?.value).toBe('Station');
    expect(pickLabel([{ value: 'Bahnhof', lang: 'de' }, { value: 'Gare', lang: 'fr' }], ['it'])?.value).toBe('Bahnhof');
  });
});

describe('buildLabelQuery', () => {
  it('asks for literal values of the label predicates of the IRIs', () => {
    const q = buildLabelQuery(['http://ex.org/a', 'http://ex.org/b'], [RDFS_LABEL]);
    expect(q).toContain('VALUES ?s { <http://ex.org/a> <http://ex.org/b> }');
    expect(q).toContain(`VALUES ?p { <${RDFS_LABEL}> }`);
    expect(q).toContain('FILTER(isLiteral(?o))');
  });
});

describe('isQueryableIri', () => {
  it('refuses IRIs that would break the query', () => {
    expect(isQueryableIri('http://ex.org/a')).toBe(true);
    expect(isQueryableIri('http://ex.org/a b')).toBe(false);
    expect(isQueryableIri('http://ex.org/a>')).toBe(false);
    expect(isQueryableIri('')).toBe(false);
  });
});

describe('parseLabelResponse', () => {
  it('reads a Response, a yasqe-style answer, a string and parsed JSON', async () => {
    const body = sparqlJson([['http://ex.org/a', RDFS_LABEL, 'A']]);
    expect(await parseLabelResponse(response(body))).toHaveLength(1);
    expect(await parseLabelResponse({ data: body })).toHaveLength(1);
    expect(await parseLabelResponse(body)).toHaveLength(1);
    expect(await parseLabelResponse(JSON.parse(body))).toHaveLength(1);
    expect(await parseLabelResponse(undefined)).toEqual([]);
  });
});

describe('labelsFromBindings', () => {
  it('takes the first predicate in the list that a subject has', async () => {
    const bindings = await parseLabelResponse(
      sparqlJson([
        ['http://ex.org/a', SKOS_PREF, 'Preferred'],
        ['http://ex.org/a', RDFS_LABEL, 'Label'],
        ['http://ex.org/b', SKOS_PREF, '  Only   pref  '],
      ])
    );
    const labels = labelsFromBindings(bindings, DEFAULT_LABEL_PREDICATES, ['en']);
    expect(labels.get('http://ex.org/a')).toBe('Label');
    expect(labels.get('http://ex.org/b')).toBe('Only pref');
  });
});

describe('LabelStore', () => {
  function store(query: jest.Mock, onLabels = jest.fn(), batchSize?: number) {
    const s = new LabelStore({ query, onLabels, languages: ['en'], batchSize });
    s.configure('http://endpoint', [RDFS_LABEL]);
    return s;
  }

  it('batches the IRIs asked for into one query and caches the answer', async () => {
    const query = jest.fn(() => Promise.resolve(response(sparqlJson([['http://ex.org/a', RDFS_LABEL, 'A']]))));
    const onLabels = jest.fn();
    const s = store(query, onLabels);

    expect(s.label('http://ex.org/a')).toBeUndefined();
    expect(s.label('http://ex.org/b')).toBeUndefined();
    expect(s.label('http://ex.org/a')).toBeUndefined();
    await flush();

    expect(query).toHaveBeenCalledTimes(1);
    expect((query.mock.calls[0] as unknown[])[0]).toContain('<http://ex.org/a> <http://ex.org/b>');
    expect((query.mock.calls[0] as unknown[])[1]).toBe('application/sparql-results+json');
    expect(onLabels).toHaveBeenCalledWith(['http://ex.org/a', 'http://ex.org/b']);
    expect(s.label('http://ex.org/a')).toBe('A');
    expect(s.peek('http://ex.org/a')).toBe('A');
    // No label, but known: not asked again
    expect(s.isKnown('http://ex.org/b')).toBe(true);
    expect(s.label('http://ex.org/b')).toBeUndefined();
    await flush();
    expect(query).toHaveBeenCalledTimes(1);
  });

  it('splits many IRIs into several queries', async () => {
    const query = jest.fn(() => Promise.resolve(response(sparqlJson([]))));
    const s = store(query, jest.fn(), 2);
    ['a', 'b', 'c', 'd', 'e'].forEach((x) => s.label(`http://ex.org/${x}`));
    await flush();
    expect(query).toHaveBeenCalledTimes(3);
  });

  it('shares the cache between stores of the same endpoint and predicates only', async () => {
    const query = jest.fn(() => Promise.resolve(response(sparqlJson([['http://ex.org/a', RDFS_LABEL, 'A']]))));
    const first = store(query);
    first.label('http://ex.org/a');
    await flush();

    const second = store(jest.fn());
    expect(second.peek('http://ex.org/a')).toBe('A');

    const other = store(jest.fn());
    other.configure('http://other-endpoint', [RDFS_LABEL]);
    expect(other.peek('http://ex.org/a')).toBeUndefined();
  });

  it('never queries an IRI that would break the query', async () => {
    const query = jest.fn(() => Promise.resolve(response(sparqlJson([]))));
    const s = store(query);
    expect(s.label('http://ex.org/a b')).toBeUndefined();
    expect(s.isKnown('http://ex.org/a b')).toBe(true);
    await flush();
    expect(query).not.toHaveBeenCalled();
  });

  it('never puts a predicate that would break the query into it', async () => {
    const query = jest.fn((_q: string) => Promise.resolve(response(sparqlJson([]))));
    const s = store(query);
    s.configure('http://endpoint', ['http://ex.org/p> } ?a ?b ?c . VALUES ?z { <http://ex.org/q', RDFS_LABEL]);
    s.label('http://ex.org/c');
    await flush();
    expect(query).toHaveBeenCalledTimes(1);
    expect(query.mock.calls[0][0]).toContain(`VALUES ?p { <${RDFS_LABEL}> }`);
    expect(query.mock.calls[0][0]).not.toContain('?a ?b ?c');
  });

  it('stops asking after a failure until it is reset, without caching anything', async () => {
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => undefined);
    const query = jest.fn(() => Promise.reject(new Error('CORS')));
    const onLabels = jest.fn();
    const s = store(query, onLabels);
    s.label('http://ex.org/a');
    await flush();
    expect(query).toHaveBeenCalledTimes(1);
    expect(onLabels).toHaveBeenCalledWith(['http://ex.org/a']);
    expect(s.isKnown('http://ex.org/a')).toBe(false);

    s.label('http://ex.org/b');
    await flush();
    expect(query).toHaveBeenCalledTimes(1);

    s.resetFailure();
    s.label('http://ex.org/b');
    await flush();
    expect(query).toHaveBeenCalledTimes(2);
    expect(warn).toHaveBeenCalledTimes(1);
    warn.mockRestore();
  });

  it('drops the answer of a lookup that was cancelled', async () => {
    let resolve: (v: unknown) => void = () => undefined;
    const query = jest.fn(() => new Promise((r) => (resolve = r)));
    const onLabels = jest.fn();
    const s = store(query, onLabels);
    s.label('http://ex.org/a');
    await flush();
    s.cancel();
    resolve(response(sparqlJson([['http://ex.org/a', RDFS_LABEL, 'A']])));
    await flush();
    expect(onLabels).not.toHaveBeenCalled();
    expect(s.peek('http://ex.org/a')).toBeUndefined();
  });
});
