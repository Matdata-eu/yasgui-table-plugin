/**
 * Table Renderer
 * Core table rendering logic using Tabulator
 */

import { TabulatorFull as Tabulator, ColumnDefinition } from 'tabulator-tables';
import { SparqlResults, SparqlBinding } from './types/sparql.js';
import { TabulatorPluginConfig, ColumnWidthMap } from './types/config.js';
import { parseResults } from './parsers/bindings-parser.js';
import { PrefixResolver } from './parsers/prefix-resolver.js';
import { UriFormatter, UriFormatterCallbacks, UriLabelSource, labelTooltip } from './formatters/uri-formatter.js';
import { LiteralFormatter } from './formatters/literal-formatter.js';
import { BnodeFormatter } from './formatters/bnode-formatter.js';
import { EllipsisFormatter } from './formatters/ellipsis-formatter.js';
import { compareBindings } from './utils/sort.js';
import { getVirtualScrollConfig } from './features/virtual-scroll.js';
import { ColumnResize } from './features/column-resize.js';
import { containsSearchTerm } from './features/search-highlight.js';
import { keepFocusInRows, FocusKeeperTable } from './features/focus-keeper.js';

/** Give the cells of a rendered row the "cell" role of a table. */
export function markCellsAsTableCells(rowEl: HTMLElement): void {
  rowEl.querySelectorAll('[role="gridcell"]').forEach((cell) => cell.setAttribute('role', 'cell'));
}

/**
 * Tabulator marks its table up as an interactive grid, but its cells can't
 * be reached with the arrow keys. Mark it up as a plain table, make the
 * scrolling body a row group (it stays focusable, for scrolling with the
 * keyboard), and let the sortable headers be focused and sorted with Enter
 * or Space.
 */
export function applyTableSemantics(root: HTMLElement): void {
  if (root.getAttribute('role') === 'grid') root.setAttribute('role', 'table');
  const holder = root.querySelector<HTMLElement>('.tabulator-tableholder');
  if (holder) {
    holder.setAttribute('role', 'rowgroup');
    holder.setAttribute('aria-label', 'Table rows');
    const body = holder.querySelector<HTMLElement>('.tabulator-table');
    if (body?.getAttribute('role') === 'rowgroup') body.removeAttribute('role');
  }
  root.querySelectorAll<HTMLElement>('.tabulator-row').forEach(markCellsAsTableCells);
  root.querySelectorAll<HTMLElement>('.tabulator-col.tabulator-sortable').forEach((header) => {
    if (header.dataset.keyboardSort) return;
    header.dataset.keyboardSort = 'true';
    header.setAttribute('tabindex', '0');
    header.addEventListener('keydown', (e: KeyboardEvent) => {
      if ((e.key === 'Enter' || e.key === ' ') && e.target === header) {
        e.preventDefault();
        // Tabulator sorts on a click on the header: asc, desc, query order.
        header.click();
      }
    });
  });
}

/** Width in pixels of the # column for a table of `rowCount` rows. */
export function rowNumberColumnWidth(rowCount: number): number {
  const digits = String(Math.max(1, Math.floor(rowCount))).length;
  return Math.max(60, 28 + digits * 9);
}

/** Labels the renderer shows for IRI cells when "Labels" is on. */
export interface TableLabelSource extends UriLabelSource {
  /** The cached label of `iri`, without looking it up. */
  peek(iri: string): string | undefined;
}

export class TableRenderer {
  private config: TabulatorPluginConfig;
  private prefixResolver: PrefixResolver;
  private uriFormatter: UriFormatter;
  private literalFormatter: LiteralFormatter;
  private bnodeFormatter: BnodeFormatter;
  private ellipsisFormatter: EllipsisFormatter;
  private _columnResize: ColumnResize | null = null;
  private table: Tabulator | null = null;
  private currentSearchTerm: string = '';
  private currentLayout: 'fitData' | 'fitColumns' = 'fitData';
  private onWidthChange?: (widths: ColumnWidthMap) => void;
  private onSortChange?: (column: string | null, dir: 'asc' | 'desc' | null) => void;
  private onCellDblClick?: (cell: { getValue: () => unknown }) => void;
  private uriFormatterCallbacks: UriFormatterCallbacks = {};
  private stopFocusKeeper: (() => void) | null = null;
  private labelSource: TableLabelSource | null = null;

  constructor(
    config: TabulatorPluginConfig,
    onWidthChange?: (widths: ColumnWidthMap) => void,
    onSortChange?: (column: string | null, dir: 'asc' | 'desc' | null) => void,
    onCellDblClick?: (cell: { getValue: () => unknown }) => void,
    uriFormatterCallbacks?: UriFormatterCallbacks
  ) {
    this.config = config;
    this.prefixResolver = new PrefixResolver(config.prefixMap);
    this.onWidthChange = onWidthChange;
    this.onSortChange = onSortChange;
    this.onCellDblClick = onCellDblClick;
    this.uriFormatterCallbacks = uriFormatterCallbacks || {};

    // Initialize formatters
    const displayConfig = config.displayConfig || {};
    this.uriFormatter = new UriFormatter(
      this.prefixResolver,
      displayConfig.uriDisplayMode || 'full',
      config.uriHrefAdapter,
      this.uriFormatterCallbacks
    );
    this.literalFormatter = new LiteralFormatter(
      displayConfig.showDatatypes || false,
      displayConfig.decimalPlaces
    );
    this.bnodeFormatter = new BnodeFormatter();
    this.ellipsisFormatter = new EllipsisFormatter(displayConfig.ellipsisMode || false);
  }

  /**
   * Render SPARQL results as table
   */
  render(container: HTMLElement, results: SparqlResults): Tabulator {
    // Parse results
    let tableData = parseResults(results);

    // Apply bindingSetAdapter if provided
    if (this.config.bindingSetAdapter) {
      const adapter = this.config.bindingSetAdapter;
      tableData = tableData.map((row) => {
        const { _id, _rowNum, ...bindingSet } = row;
        const adapted = adapter(bindingSet as any);
        return { _id, _rowNum, ...adapted };
      });
    }

    // Generate columns
    const columns = this.generateColumns(results.head.vars, tableData.length);

    // Get virtual scroll config
    const virtualScrollConfig = getVirtualScrollConfig(tableData.length);

    // Apply saved column widths if available
    const displayConfig = this.config.displayConfig || {};
    if (displayConfig.columnWidths) {
      for (const col of columns) {
        const field = col.field;
        if (field && displayConfig.columnWidths[field]) {
          col.width = displayConfig.columnWidths[field];
        }
      }
    }

    // Initialize Tabulator
    this.table = new Tabulator(container, {
      data: tableData,
      columns: columns,
      layout: 'fitData',
      ...virtualScrollConfig,
      placeholder: 'No results',
      initialSort: this.getInitialSort(displayConfig.sortState, columns),
      // Cells of a table (not an interactive grid): see applyTableSemantics
      rowFormatter: (row: { getElement: () => HTMLElement }) => markCellsAsTableCells(row.getElement()),
      ...this.config.tabulatorOptions,
    });

    // Setup column resize tracking
    if (this.onWidthChange) {
      this._columnResize = new ColumnResize(this.table, this.onWidthChange);
    }

    // Setup sort change tracking
    if (this.onSortChange) {
      this.table.on('dataSorted', (sorters: Array<{ field: string; dir: 'asc' | 'desc' }>) => {
        if (!this.onSortChange) return;
        if (sorters.length > 0) {
          this.onSortChange(sorters[0].field, sorters[0].dir);
        } else {
          // Third click on the header: back to the order of the query.
          this.onSortChange(null, null);
        }
      });
    }

    // Setup cell double-click handler
    this.registerCellDblClick();
    this.registerAccessibility();

    return this.table;
  }

  /**
   * Table semantics, keyboard sorting and a focus that survives redraws of
   * the virtual rows, once Tabulator has built its DOM.
   */
  private registerAccessibility(): void {
    const table = this.table;
    if (!table) return;
    this.stopFocusKeeper?.();
    this.stopFocusKeeper = null;
    table.on('tableBuilt', () => {
      if (this.table !== table) return;
      const root = (table as unknown as { element?: HTMLElement }).element;
      if (!root) return;
      applyTableSemantics(root);
      this.stopFocusKeeper?.();
      this.stopFocusKeeper = keepFocusInRows(table as unknown as FocusKeeperTable, root);
    });
  }

  /**
   * Register the cell double-click handler on the current table instance
   */
  private registerCellDblClick(): void {
    if (this.table && this.onCellDblClick) {
      this.table.on('cellDblClick', (_e: unknown, cell: { getValue: () => unknown }) => {
        this.onCellDblClick!(cell);
      });
    }
  }

  /**
   * Generate column definitions from SPARQL variables
   */
  private generateColumns(vars: string[], rowCount = 0): ColumnDefinition[] {
    const columns: ColumnDefinition[] = [];
    const smartFormatters = this.config.displayConfig?.smartFormatters ?? true;

    // Row number column (frozen)
    columns.push({
      title: '#',
      field: '_rowNum',
      // Wide enough for the largest row number (60px cut off "10000").
      width: rowNumberColumnWidth(rowCount),
      frozen: true,
      headerSort: false,
      resizable: true,
      hozAlign: 'center',
      formatter: (cell: never) => (cell as { getValue: () => unknown }).getValue() as string,
    });

    // Data columns
    for (const varName of vars) {
      const smartFormatter = smartFormatters ? this.getSmartFormatter(varName) : null;
      columns.push({
        title: varName,
        field: varName,
        headerSort: true,
        // asc, desc, then back to the order the query returned
        headerSortTristate: true,
        resizable: true,
        sorter: this.getColumnSorter(),
        formatter: smartFormatter
          ? (cell: never) => smartFormatter(cell)
          : (cell: never) => this.formatCell(cell),
        minWidth: 50,
      });
    }

    return columns;
  }

  /**
   * Detect a smart formatter function for a variable name based on naming conventions.
   * Returns null if no convention matches.
   */
  private getSmartFormatter(varName: string): ((cell: unknown) => string | HTMLElement) | null {
    const lower = varName.toLowerCase();
    if (lower.endsWith('stars')) return (cell) => this.formatStars(cell);
    if (lower.endsWith('percent')) return (cell) => this.formatProgress(cell);
    if (lower.endsWith('image')) return (cell) => this.formatImage(cell);
    if (lower.endsWith('color') || lower.endsWith('colour')) return (cell) => this.formatColor(cell);
    if (lower.endsWith('description')) return (cell) => this.formatDescription(cell);
    return null;
  }

  /**
   * Render a star rating (0–5) from a numeric literal binding. Values outside
   * 0–5 are shown as plain values.
   */
  private formatStars(cell: unknown): string | HTMLElement {
    const binding = (cell as { getValue: () => unknown }).getValue() as
      | { type: string; value: string }
      | undefined;
    if (!binding || binding.type !== 'literal') return this.formatCell(cell);
    const num = Number(binding.value.trim());
    const total = 5;
    // Only a rating from 0 to 5 becomes stars; any other number (a count of
    // GitHub stars, say) is shown as the number it is.
    if (binding.value.trim() === '' || !Number.isFinite(num) || num < 0 || num > total) {
      return this.formatCell(cell);
    }
    const filled = Math.round(num);
    const span = document.createElement('span');
    span.className = 'table-stars';
    span.title = String(binding.value);
    span.textContent = '★'.repeat(filled) + '☆'.repeat(total - filled);
    return span;
  }

  /**
   * Render a progress bar from a numeric literal binding. The bar shows 0–100;
   * the label shows the value itself, with the table's decimals setting.
   */
  private formatProgress(cell: unknown): string | HTMLElement {
    const binding = (cell as { getValue: () => unknown }).getValue() as
      | { type: string; value: string }
      | undefined;
    if (!binding || binding.type !== 'literal') return this.formatCell(cell);
    const num = Number(binding.value.trim());
    if (binding.value.trim() === '' || !Number.isFinite(num)) return this.formatCell(cell);
    // Only the bar is clamped to 0–100; the label states the real value, so
    // 174.5 reads "174.5%" and -76.1 reads "-76.1%".
    const pct = Math.max(0, Math.min(100, num));
    const container = document.createElement('div');
    container.className = 'table-progress';
    container.title = `${binding.value}%`;
    const bar = document.createElement('div');
    bar.className = 'table-progress-bar';
    bar.style.width = `${pct}%`;
    container.appendChild(bar);
    const label = document.createElement('span');
    label.className = 'table-progress-label';
    label.textContent = `${this.literalFormatter.formatNumber(binding as SparqlBinding)}%`;
    container.appendChild(label);
    return container;
  }

  /**
   * Render an image from a URI or literal binding containing a URL.
   */
  private formatImage(cell: unknown): string | HTMLElement {
    const binding = (cell as { getValue: () => unknown }).getValue() as
      | { type: string; value: string }
      | undefined;
    if (!binding) return '';
    const src = binding.value;
    if (!src) return '';
    const img = document.createElement('img');
    img.className = 'table-image';
    img.src = src;
    img.alt = src;
    img.title = src;
    return img;
  }

  /**
   * Render a colour swatch from a literal binding containing a CSS colour.
   */
  private formatColor(cell: unknown): string | HTMLElement {
    const binding = (cell as { getValue: () => unknown }).getValue() as
      | { type: string; value: string }
      | undefined;
    if (!binding || !binding.value) return this.formatCell(cell);
    const color = binding.value;
    const container = document.createElement('span');
    container.className = 'table-color';
    container.title = color;
    const swatch = document.createElement('span');
    swatch.className = 'table-color-swatch';
    swatch.style.backgroundColor = color;
    container.appendChild(swatch);
    const label = document.createElement('span');
    label.className = 'table-color-label';
    label.textContent = color;
    container.appendChild(label);
    return container;
  }

  /**
   * Render a description / long text as a wrapping text block.
   */
  private formatDescription(cell: unknown): string | HTMLElement {
    const binding = (cell as { getValue: () => unknown }).getValue() as
      | { type: string; value: string }
      | undefined;
    if (!binding || binding.type !== 'literal') return this.formatCell(cell);
    const span = document.createElement('span');
    span.className = 'table-description';
    span.textContent = binding.value;
    span.title = binding.value;
    return span;
  }

  /**
   * Format cell based on binding type
   */
  private formatCell(cell: unknown): string | HTMLElement {
    const binding = (cell as { getValue: () => unknown }).getValue() as
      | SparqlBinding
      | undefined;

    if (!binding) {
      return '';
    }

    let result: string | HTMLElement;
    switch (binding.type) {
      case 'uri':
        result = this.uriFormatter.format(cell as never);
        break;
      case 'literal':
        result = this.literalFormatter.format(cell as never);
        break;
      case 'bnode':
        result = this.bnodeFormatter.format(cell as never);
        break;
      default:
        result = binding.value || '';
    }

    // Get full text for tooltip
    const fullText = this.getFullTextContent(result, binding);

    // Apply ellipsis formatting if enabled
    if (this.ellipsisFormatter.isEnabled()) {
      if (typeof result === 'string') {
        const formatted = this.ellipsisFormatter.format(result);
        return formatted.isTruncated ? this.createEllipsisElement(fullText, formatted.display) : this.addTooltip(result, fullText);
      } else if (result instanceof HTMLElement) {
        const textContent = result.textContent || '';
        const formatted = this.ellipsisFormatter.format(textContent);
        if (formatted.isTruncated) {
          // Truncate the element's text in place so we preserve the element
          // itself (e.g. an anchor link) along with its event handlers such
          // as click and context-menu. Replacing it with a plain span would
          // break interactions like the right-click URI context menu.
          result.textContent = formatted.display;
          result.title = fullText;
          result.classList.add('table-ellipsis-content');
          return result;
        }
        // Ensure tooltip is on the element
        if (!result.title) {
          result.title = fullText;
        }
        return result;
      }
    }

    // Add tooltip even when ellipsis is disabled
    if (typeof result === 'string') {
      return this.addTooltip(result, fullText);
    } else if (result instanceof HTMLElement && !result.title) {
      result.title = fullText;
    }

    return result;
  }

  /**
   * Get the full text content for tooltip
   */
  private getFullTextContent(result: string | HTMLElement, binding: SparqlBinding): string {
    if (binding.type === 'literal') {
      let text = binding.value;
      if (binding['xml:lang']) {
        text += ` @${binding['xml:lang']}`;
      }
      if (binding.datatype) {
        text += ` ^^${binding.datatype}`;
      }
      return text;
    }
    
    if (typeof result === 'string') {
      return result;
    }

    // An IRI link carries its own tooltip: the full IRI (and its label)
    if (binding.type === 'uri' && result.title) {
      return result.title;
    }
    
    return result.textContent || binding.value || '';
  }

  /**
   * Add tooltip to string content
   */
  private addTooltip(content: string, tooltip: string): HTMLElement {
    const span = document.createElement('span');
    span.textContent = content;
    span.title = tooltip;
    return span;
  }

  /**
   * Create an element with ellipsis and full text on hover
   */
  private createEllipsisElement(fullText: string, truncatedText: string): HTMLElement {
    const span = document.createElement('span');
    span.textContent = truncatedText;
    span.title = fullText;
    span.className = 'table-ellipsis-content';
    return span;
  }

  /**
   * Get sorter function for SPARQL bindings: numbers numerically, dates and
   * times chronologically, booleans false before true, everything else as
   * natural text (see compareBindings).
   */
  private getColumnSorter() {
    return (
      a: SparqlBinding | undefined,
      b: SparqlBinding | undefined,
      _aRow: unknown,
      _bRow: unknown,
      _column: unknown,
      _dir: string
    ): number => compareBindings(this.withLabel(a), this.withLabel(b));
  }

  /**
   * With labels on, an IRI whose label is known sorts as that label, as the
   * cell shows it.
   */
  private withLabel(binding: SparqlBinding | undefined): SparqlBinding | undefined {
    if (!this.labelSource || !binding || binding.type !== 'uri') return binding;
    const label = this.labelSource.peek(binding.value);
    return label ? { type: 'literal', value: label } : binding;
  }

  /**
   * The saved sort as Tabulator's initialSort, or none when the column is not
   * in this result (Tabulator would log "Sort field does not exist").
   */
  private getInitialSort(
    sortState: { column: string; dir: 'asc' | 'desc' } | undefined,
    columns: Array<{ field?: string }>
  ): Array<{ column: string; dir: 'asc' | 'desc' }> {
    if (!sortState) return [];
    if (!columns.some((col) => col.field === sortState.column)) return [];
    return [{ column: sortState.column, dir: sortState.dir }];
  }

  /**
   * Update formatters with new display config
   */
  updateDisplayConfig(config: TabulatorPluginConfig): void {
    const displayConfig = config.displayConfig || {};

    if (displayConfig.uriDisplayMode) {
      this.uriFormatter.setDisplayMode(displayConfig.uriDisplayMode);
    }

    if (displayConfig.showDatatypes !== undefined) {
      this.literalFormatter.setShowDatatypes(displayConfig.showDatatypes);
    }

    if (displayConfig.ellipsisMode !== undefined) {
      this.ellipsisFormatter.setEnabled(displayConfig.ellipsisMode);
    }

    // Always sync decimal places (undefined restores raw values)
    this.literalFormatter.setDecimalPlaces(displayConfig.decimalPlaces);

    // Update uriHrefAdapter on the URI formatter
    this.uriFormatter.setUriHrefAdapter(config.uriHrefAdapter);
    // Preserve URI interaction callbacks when redrawing with new config
    this.uriFormatter.setCallbacks(this.uriFormatterCallbacks);
    // Also update config reference for bindingSetAdapter
    this.config = config;
  }

  /**
   * Force Tabulator to re-render all cells (re-runs formatters).
   * Call this after updating a formatter option that should be reflected
   * in an already-rendered table, e.g. changing the URI href adapter.
   */
  redrawTable(): void {
    this.table?.redraw(true);
  }

  /**
   * Update prefix resolver with new prefixes from YASR
   */
  updatePrefixes(prefixMap: Record<string, string>): void {
    this.prefixResolver = new PrefixResolver(prefixMap);
    // Update URI formatter with new prefix resolver while preserving current display mode, adapter and callbacks
    const currentDisplayMode = this.uriFormatter.getDisplayMode();
    this.uriFormatter = new UriFormatter(
      this.prefixResolver,
      currentDisplayMode,
      this.config.uriHrefAdapter,
      this.uriFormatterCallbacks
    );
    this.uriFormatter.setLabelSource(this.labelSource);
  }

  /**
   * Show labels from `source` in IRI cells, or the IRIs again (null). Takes
   * effect for cells drawn from now on: call redrawTable() for the others.
   */
  setLabelSource(source: TableLabelSource | null): void {
    this.labelSource = source;
    this.uriFormatter.setLabelSource(source);
  }

  /**
   * Put labels that just arrived into the IRI cells on screen that wait for
   * them. The cells are changed in place, so the selection, the scroll
   * position and the column widths stay as they are.
   */
  applyLabels(iris: string[]): void {
    const root = (this.table as unknown as { element?: HTMLElement } | null)?.element;
    if (!root || !this.labelSource) return;
    const arrived = new Set(iris);
    root.querySelectorAll<HTMLAnchorElement>('a.table-uri-link[data-label-pending]').forEach((link) => {
      const uri = link.dataset.labelPending || '';
      if (!arrived.has(uri)) return;
      delete link.dataset.labelPending;
      const label = this.labelSource?.peek(uri);
      if (!label) return;
      const tooltip = labelTooltip(label, uri);
      link.classList.add('table-uri-labelled');
      link.title = tooltip;
      const formatted = this.ellipsisFormatter.isEnabled() ? this.ellipsisFormatter.format(label) : null;
      if (formatted?.isTruncated) {
        link.textContent = formatted.display;
        link.classList.add('table-ellipsis-content');
      } else {
        link.textContent = label;
        link.classList.remove('table-ellipsis-content');
      }
      // formatCell may have wrapped the link in a span with its own tooltip
      const parent = link.parentElement;
      if (parent && parent.tagName === 'SPAN' && parent.title) parent.title = tooltip;
    });
  }

  /**
   * Apply search filter to table
   * @param searchTerm Search term to filter by (case-insensitive)
   * @returns Number of rows matching the filter
   */
  applySearchFilter(searchTerm: string): number {
    this.currentSearchTerm = searchTerm;

    if (!this.table) {
      return 0;
    }

    if (!searchTerm || searchTerm.trim() === '') {
      // Clear filter
      this.table.clearFilter();
      return this.table.getData().length;
    }

    // Apply case-insensitive filter across all columns. A cell matches on
    // what it shows (a rounded number, an abbreviated IRI) as well as on its
    // full value. Language tags only match a term that starts with "@", so
    // "en" doesn't match every English label.
    const trimmedTerm = searchTerm.trim();
    const langTerm = trimmedTerm.startsWith('@') ? trimmedTerm.slice(1).toLowerCase() : null;
    this.table.setFilter((data: Record<string, unknown>) => {
      // Search across all columns except _id and _rowNum
      for (const key of Object.keys(data)) {
        if (key === '_id' || key === '_rowNum') {
          continue;
        }

        const value = data[key];
        if (value && typeof value === 'object' && 'value' in value) {
          const binding = value as SparqlBinding;
          if (langTerm !== null) {
            const lang = binding['xml:lang'];
            if (binding.type === 'literal' && lang && lang.toLowerCase().startsWith(langTerm)) {
              return true;
            }
            continue;
          }
          for (const text of this.searchableTexts(binding)) {
            if (containsSearchTerm(text, trimmedTerm)) {
              return true;
            }
          }
        }
      }
      return false;
    });

    // Get filtered data count
    const filteredData = this.table.getData('active');
    return filteredData.length;
  }

  /** The texts a search looks in for one cell: its value and what it shows. */
  private searchableTexts(binding: SparqlBinding): string[] {
    const texts = [binding.value || ''];
    const displayConfig = this.config.displayConfig || {};
    if (binding.type === 'uri' && this.labelSource) {
      const label = this.labelSource.peek(binding.value);
      if (label) texts.push(label);
    }
    if (binding.type === 'uri' && displayConfig.uriDisplayMode === 'abbreviated') {
      texts.push(this.prefixResolver.abbreviate(binding.value));
    } else if (binding.type === 'literal') {
      const shown = this.literalFormatter.formatNumber(binding);
      if (shown !== binding.value) texts.push(shown);
    }
    return texts;
  }

  /**
   * Get the current search term
   */
  getCurrentSearchTerm(): string {
    return this.currentSearchTerm;
  }

  /**
   * Get total row count
   */
  getTotalRowCount(): number {
    if (!this.table) {
      return 0;
    }
    return this.table.getData().length;
  }

  /**
   * Get filtered row count (visible rows after search)
   */
  getFilteredRowCount(): number {
    if (!this.table) {
      return 0;
    }
    return this.table.getData('active').length;
  }

  /**
   * Change table layout mode
   */
  setLayout(mode: 'fitData' | 'fitColumns'): void {
    if (!this.table) {
      return;
    }
    
    // Store current state
    const currentData = this.table.getData();
    const currentColumns = this.table.getColumns().map(col => col.getDefinition());
    const container = this.table.element;
    
    // Check if container is valid
    if (!container) {
      console.error('Table container element is null');
      return;
    }
    
    // Get virtual scroll config
    const virtualScrollConfig = getVirtualScrollConfig(currentData.length);
    
    // Get display config
    const displayConfig = this.config.displayConfig || {};
    
    // Destroy old table
    this.table.destroy();
    
    // Create new table with new layout
    this.table = new Tabulator(container, {
      data: currentData,
      columns: currentColumns,
      layout: mode,
      ...virtualScrollConfig,
      placeholder: 'No results',
      initialSort: this.getInitialSort(displayConfig.sortState, currentColumns),
      // Cells of a table (not an interactive grid): see applyTableSemantics
      rowFormatter: (row: { getElement: () => HTMLElement }) => markCellsAsTableCells(row.getElement()),
      ...this.config.tabulatorOptions,
    });
    
    // Re-setup column resize tracking
    if (this.onWidthChange) {
      this._columnResize = new ColumnResize(this.table, this.onWidthChange);
    }
    
    // Re-setup sort change tracking
    if (this.onSortChange) {
      this.table.on('dataSorted', (sorters: Array<{ field: string; dir: 'asc' | 'desc' }>) => {
        if (!this.onSortChange) return;
        if (sorters.length > 0) {
          this.onSortChange(sorters[0].field, sorters[0].dir);
        } else {
          // Third click on the header: back to the order of the query.
          this.onSortChange(null, null);
        }
      });
    }

    // Re-setup cell double-click handler
    this.registerCellDblClick();
    this.registerAccessibility();
    
    // Re-apply search filter if one was active
    if (this.currentSearchTerm) {
      this.applySearchFilter(this.currentSearchTerm);
    }
    
    this.currentLayout = mode;
  }
}
