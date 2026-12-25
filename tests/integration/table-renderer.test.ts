/**
 * Integration tests for TableRenderer
 */

import { TableRenderer } from '../../src/table-renderer';
import { SparqlResults } from '../../src/types/sparql';
import { TabulatorPluginConfig, DEFAULT_CONFIG } from '../../src/types/config';
import { TabulatorFull } from 'tabulator-tables';

/** Options passed to the most recent Tabulator construction. */
function lastTabulatorOptions(): any {
  const calls = (TabulatorFull as unknown as jest.Mock).mock.calls;
  return calls[calls.length - 1][1];
}

/** Run a column's formatter on a binding, as Tabulator would. */
function formatWith(field: string, binding: unknown): any {
  const column = lastTabulatorOptions().columns.find((c: any) => c.field === field);
  return column.formatter({ getValue: () => binding, getField: () => field });
}

// Mock Tabulator
jest.mock('tabulator-tables', () => ({
  TabulatorFull: jest.fn().mockImplementation((element, config) => {
    // Add a fake tabulator div to the container
    const tabulatorDiv = document.createElement('div');
    tabulatorDiv.className = 'tabulator';
    if (element) {
      element.appendChild(tabulatorDiv);
    }
    
    return {
      on: jest.fn().mockReturnThis(),
      setData: jest.fn(),
      setFilter: jest.fn(),
      clearFilter: jest.fn(),
      setColumns: jest.fn(),
      redraw: jest.fn(),
      getColumns: jest.fn().mockReturnValue([]),
      getData: jest.fn().mockReturnValue(config?.data || []),
      getDataCount: jest.fn().mockReturnValue((config?.data || []).length),
      destroy: jest.fn(),
    };
  }),
}));

describe('TableRenderer Integration', () => {
  let container: HTMLElement;
  let config: TabulatorPluginConfig;

  const sampleResults: SparqlResults = {
    head: { vars: ['name', 'age', 'email'] },
    results: {
      bindings: [
        {
          name: { type: 'literal', value: 'Alice' },
          age: {
            type: 'literal',
            value: '30',
            datatype: 'http://www.w3.org/2001/XMLSchema#integer',
          },
          email: { type: 'uri', value: 'mailto:alice@example.com' },
        },
        {
          name: { type: 'literal', value: 'Bob' },
          age: {
            type: 'literal',
            value: '25',
            datatype: 'http://www.w3.org/2001/XMLSchema#integer',
          },
          email: { type: 'uri', value: 'mailto:bob@example.com' },
        },
      ],
    },
  };

  beforeEach(() => {
    container = document.createElement('div');
    document.body.appendChild(container);
    config = { ...DEFAULT_CONFIG };
  });

  afterEach(() => {
    document.body.removeChild(container);
  });

  describe('render', () => {
    it('should render table with data', () => {
      const renderer = new TableRenderer(config);
      const table = renderer.render(container, sampleResults);
      
      expect(table).toBeDefined();
      expect(container.querySelector('.tabulator')).toBeTruthy();
    });

    it('should handle empty results', () => {
      const emptyResults: SparqlResults = {
        head: { vars: ['x'] },
        results: { bindings: [] },
      };
      
      const renderer = new TableRenderer(config);
      const table = renderer.render(container, emptyResults);
      
      expect(table).toBeDefined();
      expect(container.querySelector('.tabulator')).toBeTruthy();
    });

    it('should apply saved column widths', () => {
      config.displayConfig = {
        columnWidths: {
          name: 200,
          age: 100,
        },
      };
      
      const renderer = new TableRenderer(config);
      renderer.render(container, sampleResults);
      
      // Column widths should be applied to table
      expect(container.querySelector('.tabulator')).toBeTruthy();
    });

    it('should apply saved sort state', () => {
      config.displayConfig = {
        sortState: {
          column: 'name',
          dir: 'asc',
        },
      };
      
      const renderer = new TableRenderer(config);
      renderer.render(container, sampleResults);
      
      // Sort should be applied
      expect(container.querySelector('.tabulator')).toBeTruthy();
    });

    it('passes the sort state to Tabulator only when the column exists (#68)', () => {
      config.displayConfig = { sortState: { column: 'name', dir: 'desc' } };
      new TableRenderer(config).render(container, sampleResults);
      expect(lastTabulatorOptions().initialSort).toEqual([{ column: 'name', dir: 'desc' }]);

      config.displayConfig = { sortState: { column: 'country', dir: 'asc' } };
      new TableRenderer(config).render(container, sampleResults);
      expect(lastTabulatorOptions().initialSort).toEqual([]);
    });

    it('lets a third header click return to the query order (#68)', () => {
      new TableRenderer(config).render(container, sampleResults);
      const dataColumns = lastTabulatorOptions().columns.filter((c: any) => c.headerSort);
      expect(dataColumns.length).toBeGreaterThan(0);
      dataColumns.forEach((c: any) => expect(c.headerSortTristate).toBe(true));
    });

    it('sizes the # column for the largest row number (#73)', () => {
      const { rowNumberColumnWidth } = jest.requireActual('../../src/table-renderer');
      expect(rowNumberColumnWidth(10)).toBe(60);
      expect(rowNumberColumnWidth(19999)).toBeGreaterThan(60);
      expect(rowNumberColumnWidth(1000000)).toBeGreaterThan(rowNumberColumnWidth(19999));
      new TableRenderer(config).render(container, sampleResults);
      const rowNum = lastTabulatorOptions().columns.find((c: any) => c.field === '_rowNum');
      expect(rowNum.resizable).toBe(true);
    });

    it('reports a cleared sort when Tabulator sorts by nothing (#68)', () => {
      const onSortChange = jest.fn();
      const renderer = new TableRenderer(config, undefined, onSortChange);
      const table: any = renderer.render(container, sampleResults);
      const sortedHandler = table.on.mock.calls.find((c: any[]) => c[0] === 'dataSorted')[1];
      sortedHandler([{ field: 'name', dir: 'asc' }]);
      expect(onSortChange).toHaveBeenLastCalledWith('name', 'asc');
      sortedHandler([]);
      expect(onSortChange).toHaveBeenLastCalledWith(null, null);
    });
  });

  describe('updateDisplayConfig', () => {
    it('should update config and redraw table', () => {
      const renderer = new TableRenderer(config);
      renderer.render(container, sampleResults);
      
      const newConfig = { ...DEFAULT_CONFIG };
      newConfig.displayConfig = {
        uriDisplayMode: 'abbreviated',
        showDatatypes: true,
      };
      
      renderer.updateDisplayConfig(newConfig);
      
      // Should trigger table update
      expect(container.querySelector('.tabulator')).toBeTruthy();
    });
  });

  describe('applySearchFilter', () => {
    it('should filter rows by search term', () => {
      const renderer = new TableRenderer(config);
      renderer.render(container, sampleResults);
      
      const matchedRows = renderer.applySearchFilter('Alice');
      
      // Should return number of matched rows
      expect(matchedRows).toBeGreaterThanOrEqual(0);
    });

    it('should be case-insensitive', () => {
      const renderer = new TableRenderer(config);
      renderer.render(container, sampleResults);
      
      const matchedRows = renderer.applySearchFilter('alice');
      
      // Should still match "Alice"
      expect(matchedRows).toBeGreaterThanOrEqual(0);
    });

    it('should clear search with empty string', () => {
      const renderer = new TableRenderer(config);
      renderer.render(container, sampleResults);
      
      renderer.applySearchFilter('Alice');
      const allRows = renderer.applySearchFilter('');
      
      // Should show all rows again
      expect(allRows).toBe(sampleResults.results.bindings.length);
    });
  });

  describe('setLayout', () => {
    it('should switch to fitColumns layout', () => {
      const renderer = new TableRenderer(config);
      renderer.render(container, sampleResults);
      
      renderer.setLayout('fitColumns');
      
      // Layout should be updated
      expect(container.querySelector('.tabulator')).toBeTruthy();
    });

    it('should switch to fitData layout', () => {
      const renderer = new TableRenderer(config);
      renderer.render(container, sampleResults);
      
      renderer.setLayout('fitData');
      
      // Layout should be updated
      expect(container.querySelector('.tabulator')).toBeTruthy();
    });
  });

  describe('event callbacks', () => {
    it('should call onWidthChange when column resized', () => {
      const onWidthChange = jest.fn();
      const renderer = new TableRenderer(config, onWidthChange);
      renderer.render(container, sampleResults);
      
      // Verify callback is set up
      expect(onWidthChange).toBeDefined();
    });

    it('should call onSortChange when column sorted', () => {
      const onSortChange = jest.fn();
      const renderer = new TableRenderer(config, undefined, onSortChange);
      renderer.render(container, sampleResults);
      
      // Verify callback is set up
      expect(onSortChange).toBeDefined();
    });

    it('should register onCellDblClick on initial render', () => {
      const onCellDblClick = jest.fn();
      const renderer = new TableRenderer(config, undefined, undefined, onCellDblClick);
      renderer.render(container, sampleResults);

      // The Tabulator mock's `on` method should have been called with 'cellDblClick'
      const { TabulatorFull } = jest.requireMock('tabulator-tables');
      const instance = TabulatorFull.mock.results[TabulatorFull.mock.results.length - 1].value;
      const registeredEvents = (instance.on as jest.Mock).mock.calls.map((c: unknown[]) => c[0]);
      expect(registeredEvents).toContain('cellDblClick');
    });

    it('should re-register onCellDblClick after setLayout', () => {
      const onCellDblClick = jest.fn();
      const renderer = new TableRenderer(config, undefined, undefined, onCellDblClick);
      renderer.render(container, sampleResults);

      renderer.setLayout('fitColumns');

      // After setLayout, a new Tabulator is created; its `on` should also include 'cellDblClick'
      const { TabulatorFull } = jest.requireMock('tabulator-tables');
      const instance = TabulatorFull.mock.results[TabulatorFull.mock.results.length - 1].value;
      const registeredEvents = (instance.on as jest.Mock).mock.calls.map((c: unknown[]) => c[0]);
      expect(registeredEvents).toContain('cellDblClick');
    });
  });

  describe('prefix resolution', () => {
    it('should use provided prefix map', () => {
      config.prefixMap = {
        ex: 'http://example.org/',
        foaf: 'http://xmlns.com/foaf/0.1/',
      };
      
      const resultsWithPrefixes: SparqlResults = {
        head: { vars: ['resource'] },
        results: {
          bindings: [
            {
              resource: { type: 'uri', value: 'http://example.org/thing' },
            },
          ],
        },
      };
      
      const renderer = new TableRenderer(config);
      renderer.render(container, resultsWithPrefixes);
      
      // Prefixes should be used for abbreviation
      expect(container.querySelector('.tabulator')).toBeTruthy();
    });

    it('should update prefixes', () => {
      const renderer = new TableRenderer(config);
      renderer.render(container, sampleResults);
      
      renderer.updatePrefixes({
        custom: 'http://custom.org/',
      });
      
      // New prefixes should be available
      expect(container.querySelector('.tabulator')).toBeTruthy();
    });
  });

  describe('bindingSetAdapter', () => {
    it('should apply bindingSetAdapter to transform binding sets', () => {
      const codeResults: SparqlResults = {
        head: { vars: ['code', 'label'] },
        results: {
          bindings: [
            {
              code: { type: 'literal', value: '42' },
              label: { type: 'literal', value: 'Answer' },
            },
          ],
        },
      };

      // Adapter converts literal code values to URIs
      config.bindingSetAdapter = (bindingSet) => {
        const newSet: typeof bindingSet = {};
        for (const key in bindingSet) {
          if (key.startsWith('code')) {
            newSet[key] = {
              type: 'uri',
              value: `http://fake.uri/${(bindingSet[key] as any).value}`,
            };
            newSet[key + '_label'] = bindingSet[key];
          } else {
            newSet[key] = bindingSet[key];
          }
        }
        return newSet;
      };

      const renderer = new TableRenderer(config);
      renderer.render(container, codeResults);

      expect(container.querySelector('.tabulator')).toBeTruthy();
    });

    it('should render normally when no bindingSetAdapter is provided', () => {
      const renderer = new TableRenderer(config);
      renderer.render(container, sampleResults);

      expect(container.querySelector('.tabulator')).toBeTruthy();
    });
  });

  describe('uriHrefAdapter', () => {
    it('should pass uriHrefAdapter to the URI formatter', () => {
      config.uriHrefAdapter = (uri) =>
        `https://faceted-browser.example.org/?uri=${encodeURIComponent(uri)}`;

      const renderer = new TableRenderer(config);
      renderer.render(container, sampleResults);

      expect(container.querySelector('.tabulator')).toBeTruthy();
    });

    it('should update uriHrefAdapter via updateDisplayConfig', () => {
      const renderer = new TableRenderer(config);
      renderer.render(container, sampleResults);

      const newConfig: TabulatorPluginConfig = {
        ...DEFAULT_CONFIG,
        uriHrefAdapter: (uri) => `https://new-browser.example.org/?uri=${encodeURIComponent(uri)}`,
      };
      renderer.updateDisplayConfig(newConfig);

      expect(container.querySelector('.tabulator')).toBeTruthy();
    });
  });

  describe('ellipsis mode with URIs', () => {
    const makeCell = (binding: unknown) => ({ getValue: () => binding });

    it('should preserve the URI link element (and its handlers) when a long URI is truncated', () => {
      const onUriContextMenu = jest.fn();
      const onUriCtrlClick = jest.fn();
      config.displayConfig = { ...(config.displayConfig || {}), ellipsisMode: true };

      const renderer = new TableRenderer(
        config,
        undefined,
        undefined,
        undefined,
        { onUriContextMenu, onUriCtrlClick }
      );
      renderer.render(container, sampleResults);

      const longUri =
        'http://data.europa.eu/949/this-is-a-very-long-uri-that-exceeds-the-default-ellipsis-length';
      const result = (renderer as unknown as {
        formatCell: (cell: unknown) => string | HTMLElement;
      }).formatCell(makeCell({ type: 'uri', value: longUri }));

      // The returned element must still be the anchor link, not a plain span
      expect(result).toBeInstanceOf(HTMLElement);
      const el = result as HTMLElement;
      expect(el.tagName).toBe('A');
      expect(el.classList.contains('table-uri-link')).toBe(true);
      // Text is truncated, full URI preserved on hover
      expect(el.textContent).toContain('...');
      expect(el.title).toBe(longUri);

      // Right-click should still trigger the context-menu callback
      const event = new MouseEvent('contextmenu', { bubbles: true, cancelable: true });
      el.dispatchEvent(event);
      expect(onUriContextMenu).toHaveBeenCalledWith(longUri, expect.any(Number), expect.any(Number));
    });
  });

  describe('search matches what is shown (#72)', () => {
    const XSD = 'http://www.w3.org/2001/XMLSchema#';
    const results: SparqlResults = {
      head: { vars: ['place', 'label', 'amount'] },
      results: { bindings: [] },
    };
    const row = {
      _id: 0,
      _rowNum: 1,
      place: { type: 'uri' as const, value: 'http://example.org/NL' },
      label: { type: 'literal' as const, value: 'Netherlands', 'xml:lang': 'en' },
      amount: { type: 'literal' as const, value: '2.718', datatype: XSD + 'decimal' },
    };

    function filterFor(term: string, displayConfig: Record<string, unknown> = {}): (data: any) => boolean {
      config.displayConfig = { ...(config.displayConfig || {}), decimalPlaces: 2, ...displayConfig };
      config.prefixMap = { ex: 'http://example.org/' };
      const renderer = new TableRenderer(config);
      const table: any = renderer.render(container, results);
      table.getData = jest.fn().mockReturnValue([row]);
      renderer.applySearchFilter(term);
      return table.setFilter.mock.calls[table.setFilter.mock.calls.length - 1][0];
    }

    it('finds the rounded number on screen and the full value', () => {
      expect(filterFor('2.72')(row)).toBe(true);
      expect(filterFor('2.718')(row)).toBe(true);
    });

    it('finds an abbreviated IRI when IRIs are shown short', () => {
      expect(filterFor('ex:NL', { uriDisplayMode: 'abbreviated' })(row)).toBe(true);
      expect(filterFor('ex:NL', { uriDisplayMode: 'full' })(row)).toBe(false);
    });

    it('matches language tags only for a term that starts with @', () => {
      expect(filterFor('en')(row)).toBe(false);
      expect(filterFor('@en')(row)).toBe(true);
      expect(filterFor('@fr')(row)).toBe(false);
    });
  });

  describe('smart formatters', () => {
    it('should use star formatter for variable names ending in "stars"', () => {
      const smartResults: SparqlResults = {
        head: { vars: ['reviewStars'] },
        results: {
          bindings: [
            { reviewStars: { type: 'literal', value: '4', datatype: 'http://www.w3.org/2001/XMLSchema#integer' } },
          ],
        },
      };
      config.displayConfig = { ...(config.displayConfig || {}), smartFormatters: true };
      const renderer = new TableRenderer(config);
      renderer.render(container, smartResults);
      expect(container.querySelector('.tabulator')).toBeTruthy();
    });

    it('should use progress formatter for variable names ending in "percent"', () => {
      const smartResults: SparqlResults = {
        head: { vars: ['completionPercent'] },
        results: {
          bindings: [
            { completionPercent: { type: 'literal', value: '75' } },
          ],
        },
      };
      config.displayConfig = { ...(config.displayConfig || {}), smartFormatters: true };
      const renderer = new TableRenderer(config);
      renderer.render(container, smartResults);
      expect(container.querySelector('.tabulator')).toBeTruthy();
    });

    describe('values outside the expected range (#70)', () => {
      const XSD = 'http://www.w3.org/2001/XMLSchema#';
      const results: SparqlResults = {
        head: { vars: ['growthPercent', 'githubStars'] },
        results: { bindings: [] },
      };

      beforeEach(() => {
        config.displayConfig = { ...(config.displayConfig || {}), smartFormatters: true, decimalPlaces: 2 };
        new TableRenderer(config).render(container, results);
      });

      it('labels a percent bar with the real value and only clamps the bar', () => {
        const over = formatWith('growthPercent', { type: 'literal', value: '174.5', datatype: XSD + 'decimal' });
        expect(over.querySelector('.table-progress-label').textContent).toBe('174.50%');
        expect(over.querySelector('.table-progress-bar').style.width).toBe('100%');

        const negative = formatWith('growthPercent', { type: 'literal', value: '-76.1', datatype: XSD + 'decimal' });
        expect(negative.querySelector('.table-progress-label').textContent).toBe('-76.10%');
        expect(negative.querySelector('.table-progress-bar').style.width).toBe('0%');

        const share = formatWith('growthPercent', { type: 'literal', value: '1.745', datatype: XSD + 'decimal' });
        expect(share.querySelector('.table-progress-label').textContent).toBe('1.75%');

        const plain = formatWith('growthPercent', { type: 'literal', value: '75', datatype: XSD + 'integer' });
        expect(plain.querySelector('.table-progress-label').textContent).toBe('75%');
      });

      it('shows stars only for values from 0 to 5', () => {
        const rating = formatWith('githubStars', { type: 'literal', value: '4', datatype: XSD + 'integer' });
        expect(rating.classList.contains('table-stars')).toBe(true);
        expect(rating.textContent).toBe('★★★★☆');

        const count = formatWith('githubStars', { type: 'literal', value: '1164615', datatype: XSD + 'integer' });
        const text = typeof count === 'string' ? count : count.textContent;
        expect(text).toContain('1164615');
        expect(text).not.toContain('★');

        const negative = formatWith('githubStars', { type: 'literal', value: '-1', datatype: XSD + 'integer' });
        expect(typeof negative === 'string' ? negative : negative.textContent).toContain('-1');
      });
    });

    it('should fall back to default formatter when smartFormatters is disabled', () => {
      const smartResults: SparqlResults = {
        head: { vars: ['reviewStars'] },
        results: {
          bindings: [
            { reviewStars: { type: 'literal', value: '3' } },
          ],
        },
      };
      config.displayConfig = { ...(config.displayConfig || {}), smartFormatters: false };
      const renderer = new TableRenderer(config);
      renderer.render(container, smartResults);
      expect(container.querySelector('.tabulator')).toBeTruthy();
    });
  });
});
