/**
 * "Labels: on" in the table: IRI cells show labels fetched in the background,
 * keep the IRI as link and tooltip, and sort and search on the label.
 */

import TablePlugin from '../../src/TablePlugin';
import { TableRenderer } from '../../src/table-renderer';
import { SparqlResults } from '../../src/types/sparql';
import { DEFAULT_CONFIG } from '../../src/types/config';
import { clearLabelCache } from '../../src/features/labels';
import { TabulatorFull } from 'tabulator-tables';

jest.mock('tabulator-tables', () => ({
  TabulatorFull: jest.fn().mockImplementation((element: HTMLElement, config: any) => {
    const tabulatorDiv = document.createElement('div');
    tabulatorDiv.className = 'tabulator';
    element?.appendChild(tabulatorDiv);
    return {
      element: tabulatorDiv,
      on: jest.fn().mockReturnThis(),
      setFilter: jest.fn(),
      clearFilter: jest.fn(),
      redraw: jest.fn(),
      getColumns: jest.fn().mockReturnValue([]),
      getRows: jest.fn().mockReturnValue([]),
      getData: jest.fn().mockReturnValue(config?.data || []),
      destroy: jest.fn(),
    };
  }),
}));

const RDFS_LABEL = 'http://www.w3.org/2000/01/rdf-schema#label';
const SKOS_NOTATION = 'http://www.w3.org/2004/02/skos/core#notation';
const A = 'http://example.org/a';
const B = 'http://example.org/b';

const results: SparqlResults = {
  head: { vars: ['s'] },
  results: {
    bindings: [{ s: { type: 'uri', value: A } }, { s: { type: 'uri', value: B } }],
  },
};

function lastTable(): any {
  const mock = TabulatorFull as unknown as jest.Mock;
  return mock.mock.results[mock.mock.results.length - 1].value;
}

function lastOptions(): any {
  const calls = (TabulatorFull as unknown as jest.Mock).mock.calls;
  return calls[calls.length - 1][1];
}

/** Run the formatter of column `s` for `binding` and put the cell into the table element. */
function drawCell(binding: unknown): HTMLElement {
  const column = lastOptions().columns.find((c: any) => c.field === 's');
  const el = column.formatter({ getValue: () => binding, getField: () => 's' });
  const cell = document.createElement('div');
  cell.className = 'tabulator-cell';
  cell.appendChild(el);
  lastTable().element.appendChild(cell);
  return cell;
}

function answer(rows: Array<[string, string]>, predicate = RDFS_LABEL): any {
  const body = JSON.stringify({
    head: { vars: ['s', 'p', 'o'] },
    results: {
      bindings: rows.map(([s, o]) => ({
        s: { type: 'uri', value: s },
        p: { type: 'uri', value: predicate },
        o: { type: 'literal', value: o },
      })),
    },
  });
  return { text: () => Promise.resolve(body) };
}

const wait = () => new Promise((resolve) => setTimeout(resolve, 60));

function yasr(executeQuery: jest.Mock, displayConfig: Record<string, unknown> = { showLabels: true }): any {
  return {
    results,
    resultsEl: document.createElement('div'),
    config: {
      pluginsOptions: { Table: { persistenceEnabled: false, displayConfig } },
      getPlainQueryLinkToEndpoint: () => 'https://example.org/sparql?query=x',
    },
    executeQuery,
  };
}

beforeEach(() => {
  clearLabelCache();
  localStorage.clear();
  (TabulatorFull as unknown as jest.Mock).mockClear();
});

describe('TablePlugin labels', () => {
  it('shows the label once it arrives, keeping the IRI as link and tooltip', async () => {
    const executeQuery = jest.fn(() => Promise.resolve(answer([[A, 'Alpha']])));
    const plugin = new TablePlugin(yasr(executeQuery));
    await plugin.draw();

    const cellA = drawCell({ type: 'uri', value: A });
    const cellB = drawCell({ type: 'uri', value: B });
    const linkA = cellA.querySelector('a')!;
    expect(linkA.textContent).toBe(A);
    expect(linkA.dataset.labelPending).toBe(A);

    await wait();
    expect(executeQuery).toHaveBeenCalledTimes(1);
    const [query, options] = executeQuery.mock.calls[0] as unknown as [string, any];
    expect(query).toContain(`VALUES ?s { <${A}> <${B}> }`);
    expect(options.acceptHeader).toBe('application/sparql-results+json');

    expect(linkA.textContent).toBe('Alpha');
    expect(linkA.getAttribute('href')).toBe(A);
    expect(linkA.title).toBe(`Alpha\n${A}`);
    expect(linkA.dataset.labelPending).toBeUndefined();
    // No label: the IRI stays
    const linkB = cellB.querySelector('a')!;
    expect(linkB.textContent).toBe(B);
    expect(linkB.dataset.labelPending).toBeUndefined();

    // Drawn again (scrolled back): straight from the cache, no new query
    const again = drawCell({ type: 'uri', value: A }).querySelector('a')!;
    expect(again.textContent).toBe('Alpha');
    await wait();
    expect(executeQuery).toHaveBeenCalledTimes(1);
    plugin.destroy();
  });

  it('sorts and searches on the label', async () => {
    const executeQuery = jest.fn(() => Promise.resolve(answer([[A, 'Zulu'], [B, 'Alpha']])));
    const plugin = new TablePlugin(yasr(executeQuery));
    await plugin.draw();
    drawCell({ type: 'uri', value: A });
    drawCell({ type: 'uri', value: B });
    await wait();

    const sorter = lastOptions().columns.find((c: any) => c.field === 's').sorter;
    expect(sorter({ type: 'uri', value: A }, { type: 'uri', value: B })).toBeGreaterThan(0);

    const renderer = (plugin as any).renderer as TableRenderer;
    const table = lastTable();
    renderer.applySearchFilter('zulu');
    const filter = table.setFilter.mock.calls[0][0];
    expect(filter({ s: { type: 'uri', value: A } })).toBe(true);
    expect(filter({ s: { type: 'uri', value: B } })).toBe(false);
    plugin.destroy();
  });

  it('keeps the IRIs in copied and exported data', async () => {
    const executeQuery = jest.fn(() => Promise.resolve(answer([[A, 'Alpha']])));
    const plugin = new TablePlugin(yasr(executeQuery));
    await plugin.draw();
    lastTable().getData = jest.fn(() => [{ s: { type: 'uri', value: A } }]);
    expect((plugin as any).getExportData(['s'])).toEqual([[A]]);
    plugin.destroy();
  });

  it('does not query while labels are off, and starts when they are switched on', async () => {
    const executeQuery = jest.fn(() => Promise.resolve(answer([[A, 'Alpha']])));
    const plugin = new TablePlugin(yasr(executeQuery, {}));
    await plugin.draw();
    const link = drawCell({ type: 'uri', value: A }).querySelector('a')!;
    await wait();
    expect(executeQuery).not.toHaveBeenCalled();
    expect(link.dataset.labelPending).toBeUndefined();

    (plugin as any).handleShowLabelsChange(true);
    expect(lastTable().redraw).toHaveBeenCalledWith(true);
    drawCell({ type: 'uri', value: A });
    await wait();
    expect(executeQuery).toHaveBeenCalledTimes(1);
    plugin.destroy();
  });

  it('"Label from" takes a prefixed name and asks for that predicate only', async () => {
    const executeQuery = jest.fn(() => Promise.resolve(answer([[A, 'A-1']], SKOS_NOTATION)));
    const plugin = new TablePlugin(yasr(executeQuery));
    await plugin.draw();
    (plugin as any).handleLabelPropertyChange('skos:notation');
    expect((plugin as any).config.displayConfig.labelProperty).toBe(SKOS_NOTATION);

    const link = drawCell({ type: 'uri', value: A }).querySelector('a')!;
    await wait();
    const [query] = executeQuery.mock.calls[0] as unknown as [string];
    expect(query).toContain(`VALUES ?p { <${SKOS_NOTATION}> }`);
    expect(link.textContent).toBe('A-1');

    (plugin as any).handleLabelPropertyChange('');
    expect((plugin as any).config.displayConfig.labelProperty).toBeUndefined();
    plugin.destroy();
  });

  it('uses the configured labelPredicates when "Label from" is automatic', async () => {
    const executeQuery = jest.fn(() => Promise.resolve(answer([])));
    const y = yasr(executeQuery);
    y.config.pluginsOptions.Table.labelPredicates = [SKOS_NOTATION];
    const plugin = new TablePlugin(y);
    await plugin.draw();
    drawCell({ type: 'uri', value: A });
    await wait();
    const [query] = executeQuery.mock.calls[0] as unknown as [string];
    expect(query).toContain(`VALUES ?p { <${SKOS_NOTATION}> }`);
    plugin.destroy();
  });

  it('persists the labels toggle and "Label from"', async () => {
    const y = yasr(jest.fn(() => Promise.resolve(answer([]))), {});
    y.config.pluginsOptions.Table.persistenceEnabled = true;
    const plugin = new TablePlugin(y);
    await plugin.draw();
    (plugin as any).handleShowLabelsChange(true);
    (plugin as any).handleLabelPropertyChange('rdfs:label');
    const stored = JSON.parse(localStorage.getItem('yasgui-table-default') || '{}');
    expect(stored.showLabels).toBe(true);
    expect(stored.labelProperty).toBe(RDFS_LABEL);
    plugin.destroy();

    const reloaded = new TablePlugin(y);
    expect((reloaded as any).config.displayConfig.showLabels).toBe(true);
    expect((reloaded as any).config.displayConfig.labelProperty).toBe(RDFS_LABEL);
  });

  it('shows the labels toggle and "Label from" in the view settings', async () => {
    const y = yasr(jest.fn(() => Promise.resolve(answer([]))), {});
    const plugin = new TablePlugin(y);
    await plugin.draw();
    const root = y.resultsEl as HTMLElement;
    const toggle = Array.from(root.querySelectorAll('button')).find((b) => b.textContent === 'Labels: off')!;
    const input = root.querySelector<HTMLInputElement>('.table-label-property-input')!;
    expect(toggle).toBeDefined();
    expect(input.disabled).toBe(true);
    toggle.click();
    expect(toggle.textContent).toBe('Labels: on');
    expect(input.disabled).toBe(false);
    expect((plugin as any).config.displayConfig.showLabels).toBe(true);
    plugin.destroy();
  });

  it('keeps showing IRIs when the tab has no endpoint to ask', async () => {
    const y = yasr(undefined as any);
    delete y.executeQuery;
    y.config.getPlainQueryLinkToEndpoint = undefined;
    const plugin = new TablePlugin(y);
    await plugin.draw();
    const link = drawCell({ type: 'uri', value: A }).querySelector('a')!;
    expect(link.textContent).toBe(A);
    expect(link.dataset.labelPending).toBeUndefined();
    plugin.destroy();
  });
});

describe('TableRenderer labels', () => {
  it('truncates a long label that arrives when ellipsis is on', () => {
    const renderer = new TableRenderer({
      ...DEFAULT_CONFIG,
      displayConfig: { ...DEFAULT_CONFIG.displayConfig, ellipsisMode: true },
    });
    const long = 'L'.repeat(300);
    const known = new Map<string, string>();
    renderer.setLabelSource({
      label: (iri) => known.get(iri),
      isKnown: (iri) => known.has(iri),
      peek: (iri) => known.get(iri),
    });
    renderer.render(document.createElement('div'), results);
    const link = drawCell({ type: 'uri', value: A }).querySelector('a')!;
    known.set(A, long);
    renderer.applyLabels([A]);
    expect(link.textContent!.length).toBeLessThan(long.length);
    expect(link.classList.contains('table-ellipsis-content')).toBe(true);
    expect(link.title).toBe(`${long}\n${A}`);
  });
});
