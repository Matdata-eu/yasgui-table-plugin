/**
 * Main Plugin Class
 * Implements the YASR plugin interface for table rendering
 */

import '../styles/index.css';
import { TabulatorPluginConfig, DEFAULT_CONFIG, Yasr, PrefixMap } from './types/config.js';
import { SparqlResults } from './types/sparql.js';
import { SelectionRange } from './types/table.js';
import { Tabulator } from './types/tabulator.js';
import { TableRenderer } from './table-renderer.js';
import { SearchControl } from './controls/search-control.js';
import { DisplayControls } from './controls/display-controls.js';
import { FitControls } from './controls/fit-controls.js';
import { ContentModal } from './controls/content-modal.js';
import { DescribeModal } from './controls/describe-modal.js';
import { ExportControls } from './controls/export-controls.js';
import { LinkPrefixControl } from './controls/link-prefix-control.js';
import { HelpReferenceControl } from './controls/help-reference-control.js';
import { CellSelection } from './features/cell-selection.js';
import { ClipboardManager } from './features/clipboard.js';
import { loadDisplayConfig, saveDisplayConfig } from './utils/storage.js';
import { validateConfig } from './utils/validators.js';
import { getCurrentTheme, watchThemeChanges } from './utils/theme.js';
import { parseDescribeResponse } from './parsers/describe-parser.js';
import { buildResourceQuery, sanitizePrefixes, ResourceDirection } from './parsers/resource-query.js';
import { getHostToolbar, hasHostDescribe, toHostDirection } from './utils/host-api.js';
import { icon } from './utils/icons.js';
import { LabelStore, DEFAULT_LABEL_PREDICATES } from './features/labels.js';
import { PrefixResolver } from './parsers/prefix-resolver.js';

type EventHandler = (...args: unknown[]) => void;

interface PersistentConfig {
  [key: string]: unknown;
}

interface DownloadInfo {
  getData: () => string;
  filename: string;
  contentType: string;
  buttonTitle: string;
}

class TablePlugin {
  public helpReference?: string;
  private yasr: Yasr;
  
  private iconSvg: string = icon('table');

  private config: TabulatorPluginConfig;
  private table: Tabulator | null = null;
  private container: HTMLElement | null = null;
  private renderer: TableRenderer | null = null;
  private searchControl: SearchControl | null = null;
  private displayControls: DisplayControls | null = null;
  private fitControls: FitControls | null = null;
  private contentModal: ContentModal | null = null;
  /** @deprecated Fallback for yasr without the host describe panel. */
  private describeModal: DescribeModal | null = null;
  private exportControls: ExportControls | null = null;
  private describeAbortController: AbortController | null = null;
  private uriContextMenu: HTMLElement | null = null;
  /** Removes the listeners of the open URI menu. */
  private uriContextMenuCleanup: (() => void) | null = null;
  private linkPrefixControl: LinkPrefixControl | null = null;
  private helpReferenceControl: HelpReferenceControl | null = null;
  private cellSelection: CellSelection | null = null;
  private clipboardManager: ClipboardManager | null = null;
  private eventHandlers: Map<string, EventHandler[]> = new Map();
  private themeObserverCleanup: (() => void) | null = null;
  /** The document keydown listener (copy, Escape); one per plugin. */
  private keydownHandler: ((e: KeyboardEvent) => void) | null = null;
  /** The result the table was last drawn for, to tell a new result from a redraw. */
  private drawnResults: SparqlResults | null = null;
  /** Elements this plugin put into the yasr plugin toolbar slot (host API). */
  private hostToolbarItems: HTMLElement[] = [];
  /** Labels of IRI cells ("Labels: on"), fetched in the background. */
  private labelStore: LabelStore;

  constructor(yasr: Yasr) {
    this.yasr = yasr;
    this.helpReference = 'https://yasgui-doc.matdata.eu/docs/user-guide#table-plugin';
    
    // Get plugin config from yasr.config if available
    // MatGUI registers the plugin as "Table"; in legacy yasgui it takes the
    // place of the built-in "table": read the options under either name.
    const pluginsOptions = (yasr.config as any)?.pluginsOptions;
    const pluginConfig = (pluginsOptions?.['Table'] ?? pluginsOptions?.['table']) as TabulatorPluginConfig | undefined;
    this.config = { ...DEFAULT_CONFIG, ...pluginConfig };

    // Validate and merge config (deep-merge displayConfig so partial user config
    // does not wipe defaults such as decimalPlaces).
    const validated = validateConfig(pluginConfig || {});
    this.config = {
      ...DEFAULT_CONFIG,
      ...validated,
      displayConfig: {
        ...DEFAULT_CONFIG.displayConfig,
        ...(validated.displayConfig || {}),
      },
    };

    // Stash the developer-supplied adapter so it can be restored when the user
    // clears their own prefix override.
    (this.config as any)._developerUriHrefAdapter = this.config.uriHrefAdapter;

    // Load persisted display config
    if (this.config.persistenceEnabled) {
      const stored = loadDisplayConfig(this.config.persistenceKey || 'yasgui-table-default');
      if (stored) {
        // Sort and search used to be saved too; they belong to one result, so
        // ignore them when an older version left them behind.
        const { sortState: _sort, lastSearch: _search, ...persisted } = stored;
        this.config.displayConfig = { ...this.config.displayConfig, ...persisted };
      }
    }

    // Build uriHrefAdapter from persisted uriLinkPrefix if no developer adapter is set
    if (!this.config.uriHrefAdapter && this.config.displayConfig?.uriLinkPrefix) {
      const prefix = this.config.displayConfig.uriLinkPrefix;
      this.config.uriHrefAdapter = (uri: string) => prefix + uri;
    }

    // Initialize renderer with callbacks
    this.renderer = new TableRenderer(
      this.config,
      (widths) => this.handleColumnWidthChange(widths),
      (column, dir) => this.handleSortChange(column, dir),
      (cell) => {
        const value = cell.getValue();
        let content = '';
        if (value && typeof value === 'object' && 'value' in value) {
          content = (value as { value: string }).value || '';
        } else {
          content = String(value || '');
        }
        // Nothing to show for an unbound or empty cell
        if (!content) return;
        this.contentModal?.show(content, 'Cell content');
        this.emit('cellDoubleClick', { content });
      },
      {
        onUriCtrlClick: (uri, direction) => this.handleUriCtrlClick(uri, direction),
        onUriContextMenu: (uri, x, y) => this.handleUriContextMenu(uri, x, y),
      }
    );

    this.labelStore = new LabelStore({
      query: (query, accept, signal) => this.executeBackgroundQuery(query, accept, signal),
      onLabels: (iris) => {
        this.renderer?.applyLabels(iris);
        this.emit('labelsLoaded', { count: iris.length });
      },
    });
  }

  /**
   * Plugin priority (higher = shown first in tabs)
   */
  static get priority() {
    return 10;
  }

  /**
   * Plugin label for tab display
   */
  static get label() {
    return 'Table';
  }

  /**
   * Return icon for plugin selector
   * @returns {Element} Icon element
   */
  getIcon(): Element | undefined {
    const iconEl = document.createElement('div');
    iconEl.innerHTML = this.iconSvg;
    return iconEl.firstElementChild || undefined;
  }

  /**
   * Check if plugin can handle the current results
   * @returns {boolean} True if results are tabular
   */
  canHandleResults(): boolean {
    if (!this.yasr || !this.yasr.results) return false;

    const results = this.yasr.results;
    
    // YASR wraps results in a json property
    const data = (results as { json?: SparqlResults }).json || (results as SparqlResults);
    
    return !!(
      data &&
      data.head &&
      Array.isArray(data.head.vars) &&
      data.head.vars.length > 0 &&
      data.results &&
      Array.isArray(data.results.bindings)
    );
  }
  
  /**
   * Get the actual SPARQL results from YASR's wrapper
   */
  private getResultsData(): SparqlResults | null {
    if (!this.yasr.results) return null;
    
    // YASR may wrap results in a json property
    const data = (this.yasr.results as { json?: SparqlResults }).json || (this.yasr.results as SparqlResults);
    
    return data && data.head && data.results ? data : null;
  }

  /**
   * Renders the table visualization
   */
  async draw(_persistentConfig?: PersistentConfig): Promise<void> {
    // A display setting redraws the table: keep View settings open, with
    // focus where it was, instead of closing it on every toggle.
    const reopenDisplay = this.displayControls?.isOpenNow() ? this.displayControls.getFocusedItemIndex() : null;

    // yasr empties its toolbar slot before it calls draw(), but the plugin also
    // redraws itself (e.g. after a display setting changed): drop our own items.
    this.removeHostToolbarItems();
    if (this.themeObserverCleanup) {
      this.themeObserverCleanup();
      this.themeObserverCleanup = null;
    }

    // Create container
    const container = document.createElement('div');
    container.className = 'yasgui-table-plugin';
    
    // Detect and apply theme
    const theme = getCurrentTheme();
    container.setAttribute('data-theme', theme);
    
    this.container = container;

    // Watch for theme changes
    this.themeObserverCleanup = watchThemeChanges(container, (newTheme) => {
      this.hostToolbarItems.forEach((item) => item.setAttribute('data-theme', newTheme));
      this.emit('themeChange', { theme: newTheme });
    });

    try {
      // Fetch and merge prefixes from YASR instance (can be updated on each draw)
      // Note: config.prefixMap accumulates prefixes across multiple draw() calls
      // - Initialized once to {} if undefined
      // - YASR prefixes are merged in (same prefix = overwrite)
      // - COMMON_PREFIXES are always included via PrefixResolver
      if (!this.config.prefixMap) {
        this.config.prefixMap = {};
      }
      
      if (this.yasr && (this.yasr as any).getPrefixes) {
        const prefixes = (this.yasr as any).getPrefixes();
        if (prefixes && typeof prefixes === 'object') {
          Object.entries(prefixes).forEach(([prefix, uri]) => {
            if (uri && prefix && typeof uri === 'string') {
              // Merge prefix into existing map (preserves previous prefixes)
              this.config.prefixMap![prefix] = uri;
            }
          });
          
          // Update renderer with merged prefixes
          if (this.renderer) {
            this.renderer.updatePrefixes(this.config.prefixMap);
          }
        }
      }

      // Labels on: look them up against this tab's endpoint (a failed lookup
      // of an earlier draw is tried again)
      this.labelStore.resetFailure();
      this.syncLabelSource();

      // Get actual results data
      const results = this.getResultsData();

      // A new result (a new query, or the same one run again) starts in the
      // order the query gave and without a search. Redraws of the same result
      // (a display setting changed, the user came back from another view)
      // keep the sort and the search.
      if (results !== this.drawnResults) {
        this.drawnResults = results;
        if (this.config.displayConfig) {
          this.config.displayConfig.sortState = undefined;
          this.config.displayConfig.lastSearch = undefined;
        }
      }
      
      // Check if we have results
      if (!results) {
        container.appendChild(this.createEmptyState('No query results available'));
        // Append to YASR results element
        const resultsEl = (this.yasr as any).resultsEl as HTMLElement;
        if (resultsEl) {
          resultsEl.innerHTML = '';
          resultsEl.appendChild(container);
        }
        return;
      }

      // Check if results are empty
      if (
        !results.results ||
        !results.results.bindings ||
        results.results.bindings.length === 0
      ) {
        container.appendChild(this.createEmptyState('No results returned by the query'));
        // Append to YASR results element
        const resultsEl = (this.yasr as any).resultsEl as HTMLElement;
        if (resultsEl) {
          resultsEl.innerHTML = '';
          resultsEl.appendChild(container);
        }
        return;
      }

      // Performance warning for very large datasets
      const rowCount = results.results.bindings.length;
      if (rowCount > 100000) {
        const warning = document.createElement('div');
        warning.className = 'table-performance-warning';
        warning.innerHTML = `${icon('triangle-alert')} <span><strong>Performance notice:</strong> this table contains ${rowCount.toLocaleString()} rows. Rendering may be slow. Consider filtering your query.</span>`;
        container.appendChild(warning);
      }

      // Newer yasr versions (host API) offer a toolbar slot for plugin
      // controls; older ones don't, and the plugin draws its own toolbar.
      const hostToolbar = getHostToolbar(this.yasr);
      const useHostToolbar = !!hostToolbar;

      // Create search control
      this.searchControl = new SearchControl({
        placeholder: 'Search in table...',
        debounceMs: 300,
        onSearch: (searchTerm: string) => this.handleSearch(searchTerm),
        hostToolbar: useHostToolbar,
      });

      // Create display controls
      const displayConfig = this.config.displayConfig || {};
      this.displayControls = new DisplayControls({
        uriDisplayMode: displayConfig.uriDisplayMode || 'full',
        showDatatypes: displayConfig.showDatatypes ?? false,
        ellipsisMode: displayConfig.ellipsisMode ?? true,
        smartFormatters: displayConfig.smartFormatters ?? true,
        decimalPlaces: displayConfig.decimalPlaces,
        showLabels: displayConfig.showLabels ?? false,
        labelProperty: this.abbreviateForInput(displayConfig.labelProperty),
        onShowLabelsChange: (show) => this.handleShowLabelsChange(show),
        onLabelPropertyChange: (value) => this.handleLabelPropertyChange(value),
        onUriDisplayChange: (mode) => this.handleUriDisplayChange(mode),
        onShowDatatypesChange: (show) => this.handleShowDatatypesChange(show),
        onEllipsisModeChange: (enabled) => this.handleEllipsisModeChange(enabled),
        onSmartFormattersChange: (enabled) => this.handleSmartFormattersChange(enabled),
        onDecimalPlacesChange: (places) => this.handleDecimalPlacesChange(places),
        hostToolbar: useHostToolbar,
      });

      // Create fit controls
      this.fitControls = new FitControls({
        onFitToData: () => this.handleFitToData(),
        onFitToWindow: () => this.handleFitToWindow(),
        hostToolbar: useHostToolbar,
      });

      // Create content modal
      this.contentModal = new ContentModal();

      // Create DESCRIBE results modal (fallback when yasr has no describe panel)
      this.describeModal = new DescribeModal({
        onDescribe: (uri, direction) => this.runResourceQuery(uri, direction, false),
      });

      // Create export controls
      this.exportControls = new ExportControls({
        onMarkdownCopy: () => this.handleMarkdownExport(),
        onCsvCopy: () => this.handleCsvExport(),
        onTsvCopy: () => this.handleTsvExport(),
        hostToolbar: useHostToolbar,
      });

      // Create link prefix control
      const currentPrefix = displayConfig.uriLinkPrefix || '';
      this.linkPrefixControl = new LinkPrefixControl({
        prefix: currentPrefix,
        onPrefixChange: (prefix) => this.handleLinkPrefixChange(prefix),
        hostToolbar: useHostToolbar,
      });

      // Create help reference control
      this.helpReferenceControl = new HelpReferenceControl({ hostToolbar: useHostToolbar });

      if (hostToolbar) {
        this.renderHostToolbar(hostToolbar, theme);
      } else {
        // Add controls toolbar to container
        // @deprecated own toolbar: fallback for yasr without getPluginToolbar()
        const toolbar = document.createElement('div');
        toolbar.className = 'table-controls-toolbar';
        toolbar.appendChild(this.searchControl.getElement());
        toolbar.appendChild(this.displayControls.getElement());
        toolbar.appendChild(this.fitControls.getElement());
        toolbar.appendChild(this.exportControls.getElement());
        toolbar.appendChild(this.linkPrefixControl.getElement());
        toolbar.appendChild(this.helpReferenceControl.getElement());
        container.appendChild(toolbar);
      }

      // Create table container (separate from search control)
      const tableContainer = document.createElement('div');
      tableContainer.className = 'yasgui-table-container';
      container.appendChild(tableContainer);

      // Render table
      if (this.renderer) {
        this.table = this.renderer.render(tableContainer, results);

        // Initialize clipboard manager
        this.clipboardManager = new ClipboardManager();

        // Initialize cell selection (dropping the one of the previous draw)
        this.cellSelection?.destroy();
        this.cellSelection = new CellSelection(this.table, (range) => {
          this.emit('selectionChange', { range });
        });

        // Add keyboard handler for Ctrl+C / Cmd+C
        this.attachKeyboardHandlers();

        // Tabulator builds the table asynchronously: before 'tableBuilt' it
        // has no data yet, so the row count would read "0 rows".
        const table = this.table;
        table.on('tableBuilt', () => {
          if (this.table !== table || !this.renderer || !this.searchControl) return;
          // Restore last search term if available
          const lastSearch = this.config.displayConfig?.lastSearch;
          if (lastSearch) {
            this.searchControl.setSearchTerm(lastSearch, true);
          } else {
            // Update initial row count
            const totalRows = this.renderer.getTotalRowCount();
            this.searchControl.updateRowCount(totalRows, totalRows);
          }
        });

        // Save config on changes
        this.persistDisplayConfig();
      }
    } catch (error) {
      console.error('Failed to render table:', error);
      container.appendChild(
        this.createEmptyState('Error rendering table. Please check the console for details.')
      );
    }

    // Append to YASR results element
    const resultsEl = (this.yasr as any).resultsEl as HTMLElement;
    if (resultsEl) {
      resultsEl.innerHTML = '';
      resultsEl.appendChild(container);
    }

    // The plugin fills its results element, which MatGUI gives a height.
    // Legacy yasgui doesn't: the element is 0px high and no rows show. Give
    // the table its own height there.
    if (resultsEl && !getHostToolbar(this.yasr) && resultsEl.getClientRects().length > 0 && resultsEl.clientHeight === 0) {
      container.classList.add('yasgui-table-plugin--own-height');
    }

    if (reopenDisplay !== null && this.displayControls?.getElement().isConnected) {
      this.displayControls.restoreOpen(reopenDisplay);
    }
  }

  /**
   * Put the plugin controls into the yasr plugin toolbar slot (host API):
   * search, Fit, Copy, link prefix and help on the left, view settings at the
   * far right.
   */
  private renderHostToolbar(bar: HTMLElement, theme: string): void {
    const add = (el: HTMLElement) => {
      el.classList.add('table-host-toolbar-item');
      el.setAttribute('data-theme', theme);
      bar.appendChild(el);
      this.hostToolbarItems.push(el);
    };

    if (this.searchControl) add(this.searchControl.getElement());
    if (this.fitControls) add(this.fitControls.getElement());
    if (this.exportControls) add(this.exportControls.getElement());
    if (this.linkPrefixControl) add(this.linkPrefixControl.getElement());

    const spacer = document.createElement('span');
    spacer.className = 'yasr_toolbarSpacer';
    add(spacer);

    if (this.helpReferenceControl) add(this.helpReferenceControl.getElement());
    // View settings always sit at the far right
    if (this.displayControls) add(this.displayControls.getElement());
  }

  /**
   * Remove the elements this plugin put into the yasr plugin toolbar slot.
   */
  private removeHostToolbarItems(): void {
    this.hostToolbarItems.forEach((item) => item.remove());
    this.hostToolbarItems = [];
  }

  /**
   * Create empty state message
   */
  private createEmptyState(message: string): HTMLElement {
    const emptyState = document.createElement('div');
    emptyState.className = 'yasgui-table-empty';
    emptyState.style.padding = '40px';
    emptyState.style.textAlign = 'center';
    emptyState.style.color = 'var(--table-text-muted, #999)';
    emptyState.textContent = message;
    return emptyState;
  }

  /**
   * Provide download functionality (used by Yasr Plugin interface)
   */
  download(filename?: string): DownloadInfo | undefined {
    const results = this.getResultsData();
    if (!results || !this.table || !this.clipboardManager) return undefined;

    const headers = results.head?.vars || [];
    const data = this.getExportData(headers);
    const csv = this.clipboardManager.formatAsCSV(data, headers);

    return {
      contentType: 'text/csv',
      getData: () => csv,
      filename: filename || this.generateFilename(),
      buttonTitle: 'Download as CSV'
    };
  }
  
  /**
   * Cleanup method called when plugin is destroyed
   */
  destroy(): void {
    this.detachKeyboardHandlers();
    this.labelStore.cancel();
    this.cellSelection?.destroy();
    this.cellSelection = null;

    // Cleanup theme observer
    if (this.themeObserverCleanup) {
      this.themeObserverCleanup();
      this.themeObserverCleanup = null;
    }
    
    if (this.table) {
      this.table.destroy();
      this.table = null;
    }
    if (this.searchControl) {
      this.searchControl.destroy();
      this.searchControl = null;
    }
    if (this.displayControls) {
      this.displayControls.destroy();
      this.displayControls = null;
    }
    if (this.fitControls) {
      this.fitControls.destroy();
      this.fitControls = null;
    }
    if (this.exportControls) {
      this.exportControls.destroy();
      this.exportControls = null;
    }
    if (this.linkPrefixControl) {
      this.linkPrefixControl.destroy();
      this.linkPrefixControl = null;
    }
    if (this.helpReferenceControl) {
      this.helpReferenceControl.destroy();
      this.helpReferenceControl = null;
    }
    if (this.contentModal) {
      this.contentModal.close();
      this.contentModal = null;
    }
    if (this.describeModal) {
      this.describeModal.close();
      this.describeModal = null;
    }
    if (this.describeAbortController) {
      this.describeAbortController.abort();
      this.describeAbortController = null;
    }
    this.removeHostToolbarItems();
    this.removeUriContextMenu();
    this.eventHandlers.clear();
    this.container = null;
  }

  /**
   * Get current plugin configuration
   */
  getConfig(): TabulatorPluginConfig {
    return { ...this.config };
  }

  /**
   * Update plugin configuration
   */
  updateConfig(updates: Partial<TabulatorPluginConfig>): void {
    // Merge updates
    this.config = { ...this.config, ...updates };
    if (updates.displayConfig) {
      this.config.displayConfig = { ...this.config.displayConfig, ...updates.displayConfig };
    }

    // Validate
    const validated = validateConfig(this.config);
    this.config = { ...this.config, ...validated };

    // Update renderer if it exists
    if (this.renderer) {
      this.renderer.updateDisplayConfig(this.config);
    }

    // Persist if enabled
    this.persistDisplayConfig();

    // Emit event
    this.emit('configChange', { config: this.config });

    // Re-render table if it exists
    const results = this.getResultsData();
    if (this.table && this.container && results) {
      // Re-draw asynchronously
      this.draw().catch(err => console.error('Failed to re-render table:', err));
    }
  }

  /**
   * Get current cell/row selection
   */
  getSelection(): SelectionRange | null {
    return this.cellSelection?.getSelectionRange() || null;
  }

  /**
   * Clear current selection
   */
  clearSelection(): void {
    this.cellSelection?.clearSelection();
    this.emit('selectionCleared', {});
  }

  /**
   * Register event handler
   */
  on(event: string, handler: EventHandler): void {
    if (!this.eventHandlers.has(event)) {
      this.eventHandlers.set(event, []);
    }
    this.eventHandlers.get(event)!.push(handler);
  }

  /**
   * Unregister event handler
   */
  off(event: string, handler: EventHandler): void {
    const handlers = this.eventHandlers.get(event);
    if (handlers) {
      const index = handlers.indexOf(handler);
      if (index > -1) {
        handlers.splice(index, 1);
      }
    }
  }

  /**
   * Emit event to registered handlers
   */
  private emit(event: string, data?: unknown): void {
    const handlers = this.eventHandlers.get(event);
    if (handlers) {
      handlers.forEach((handler) => handler(data));
    }
  }

  /**
   * Save the view settings that are meant to last (display options, decimals,
   * column widths, link prefix). Sort and search belong to one result and are
   * not saved. ("Raw" decimals are written as null by saveDisplayConfig.)
   */
  private persistDisplayConfig(): void {
    if (!this.config.persistenceEnabled || !this.config.displayConfig) return;
    const dc = this.config.displayConfig;
    saveDisplayConfig(this.config.persistenceKey || 'yasgui-table-default', {
      uriDisplayMode: dc.uriDisplayMode || 'full',
      showDatatypes: dc.showDatatypes ?? false,
      ellipsisMode: dc.ellipsisMode ?? true,
      smartFormatters: dc.smartFormatters ?? true,
      decimalPlaces: dc.decimalPlaces,
      columnWidths: dc.columnWidths,
      uriLinkPrefix: dc.uriLinkPrefix,
      showLabels: dc.showLabels ?? false,
      labelProperty: dc.labelProperty || undefined,
    });
  }

  /** The label predicates in use: the one chosen in "Label from", or the configured list. */
  private getLabelPredicates(): string[] {
    const chosen = this.config.displayConfig?.labelProperty;
    if (chosen) return [chosen];
    const configured = this.config.labelPredicates;
    return configured && configured.length > 0 ? configured : DEFAULT_LABEL_PREDICATES;
  }

  /**
   * Give the renderer the label store when labels are on (and the endpoint can
   * be asked), or take it away.
   */
  private syncLabelSource(): void {
    const on = !!this.config.displayConfig?.showLabels && (!!this.yasr.executeQuery || !!this.getEndpoint());
    if (!on) {
      this.labelStore.cancel();
      this.renderer?.setLabelSource(null);
      return;
    }
    this.labelStore.configure(this.getEndpoint() || '', this.getLabelPredicates());
    this.renderer?.setLabelSource(this.labelStore);
  }

  /** A full IRI as the user would type it in "Label from" (prefixed when a prefix is known). */
  private abbreviateForInput(iri: string | undefined): string {
    if (!iri) return '';
    const short = new PrefixResolver(this.config.prefixMap).abbreviate(iri);
    // Without a matching prefix abbreviate() only drops the scheme: show the IRI whole
    return short === iri.replace(/^https?:\/\//i, '') ? iri : short;
  }

  /**
   * Turn labels for IRI cells on or off. Redraws the cells in place, so the
   * View settings stay open.
   */
  private handleShowLabelsChange(show: boolean): void {
    if (!this.config.displayConfig) {
      this.config.displayConfig = {};
    }
    this.config.displayConfig.showLabels = show;
    this.persistDisplayConfig();
    this.syncLabelSource();
    if (this.renderer) {
      this.renderer.updateDisplayConfig(this.config);
      this.renderer.redrawTable();
    }
    this.emit('showLabelsChange', { showLabels: show });
  }

  /**
   * "Label from": a prefixed name (rdfs:label), an IRI (with or without
   * angle brackets), or empty for automatic.
   */
  private handleLabelPropertyChange(value: string): void {
    let iri = value.trim().replace(/^<(.*)>$/, '$1');
    if (iri && !/^[a-z][\w+.-]*:\/\//i.test(iri)) {
      iri = new PrefixResolver(this.config.prefixMap).expand(iri);
    }
    if (!this.config.displayConfig) {
      this.config.displayConfig = {};
    }
    this.config.displayConfig.labelProperty = iri || undefined;
    this.persistDisplayConfig();
    this.syncLabelSource();
    if (this.renderer) {
      this.renderer.redrawTable();
    }
    this.emit('labelPropertyChange', { labelProperty: iri });
  }

  /**
   * Handle column width changes
   */
  private handleColumnWidthChange(widths: Record<string, number>): void {
    // Update config
    if (!this.config.displayConfig) {
      this.config.displayConfig = {};
    }
    this.config.displayConfig.columnWidths = widths;

    this.persistDisplayConfig();

    // Emit event
    this.emit('columnResize', { widths });
  }

  /**
   * Handle sort changes
   */
  private handleSortChange(column: string | null, dir: 'asc' | 'desc' | null): void {
    // Update config. The sort belongs to the current result only: it is kept
    // for redraws of that result, cleared for a new one and never saved, so it
    // can't override the ORDER BY of a later query.
    if (!this.config.displayConfig) {
      this.config.displayConfig = {};
    }
    this.config.displayConfig.sortState = column && dir ? { column, dir } : undefined;

    // Emit event
    this.emit('columnSort', { column, dir });
  }

  /**
   * Handle URI display mode change
   */
  private handleUriDisplayChange(mode: 'full' | 'abbreviated'): void {
    this.updateConfig({
      displayConfig: {
        ...this.config.displayConfig,
        uriDisplayMode: mode,
      },
    });
  }

  /**
   * Handle show datatypes change
   */
  private handleShowDatatypesChange(show: boolean): void {
    this.updateConfig({
      displayConfig: {
        ...this.config.displayConfig,
        showDatatypes: show,
      },
    });
  }

  /**
   * Handle ellipsis mode change
   */
  private handleEllipsisModeChange(enabled: boolean): void {
    this.updateConfig({
      displayConfig: {
        ...this.config.displayConfig,
        ellipsisMode: enabled,
      },
    });
  }

  /**
   * Handle smart formatters change
   */
  private handleSmartFormattersChange(enabled: boolean): void {
    this.updateConfig({
      displayConfig: {
        ...this.config.displayConfig,
        smartFormatters: enabled,
      },
    });
  }

  /**
   * Handle decimal places change (undefined = raw value).
   * Uses the lightweight renderer redraw path (like link prefix) so the
   * Display dropdown stays open while the table cells update.
   */
  private handleDecimalPlacesChange(places: number | undefined): void {
    if (!this.config.displayConfig) {
      this.config.displayConfig = {};
    }
    this.config.displayConfig.decimalPlaces = places;

    this.persistDisplayConfig();

    // Update formatter and force Tabulator to re-render existing cells
    if (this.renderer) {
      this.renderer.updateDisplayConfig(this.config);
      this.renderer.redrawTable();
    }

    this.emit('decimalPlacesChange', { decimalPlaces: places });
  }

  /**
   * Handle link prefix change from the UI control.
   * When the user sets a prefix, it overrides any developer-supplied uriHrefAdapter.
   * When cleared, the developer-supplied adapter (if any) is restored.
   */
  private handleLinkPrefixChange(prefix: string): void {
    // Build the adapter from the prefix (empty prefix removes user adapter)
    const newAdapter = prefix ? (uri: string) => prefix + uri : undefined;

    if (!this.config.displayConfig) {
      this.config.displayConfig = {};
    }
    this.config.displayConfig.uriLinkPrefix = prefix ? prefix : undefined;

    // Store the current developer-provided adapter so we can restore it when
    // the user clears their prefix. We keep a separate reference on the config
    // only for this purpose.
    const cfg = this.config as any;
    if (prefix) {
      this.config.uriHrefAdapter = newAdapter;
    } else {
      // Restore developer adapter (may be undefined)
      this.config.uriHrefAdapter = cfg._developerUriHrefAdapter;
    }

    this.persistDisplayConfig();

    // Update formatter and force Tabulator to re-render existing cells
    if (this.renderer) {
      this.renderer.updateDisplayConfig(this.config);
      this.renderer.redrawTable();
    }

    this.emit('linkPrefixChange', { prefix });
  }

  /**
   * Handle fit to data
   */
  private handleFitToData(): void {
    if (this.table && this.renderer) {
      // Re-render with fitData layout
      this.renderer.setLayout('fitData');
      this.emit('layoutChange', { layout: 'fitData' });
    }
  }

  /**
   * Handle fit to window
   */
  private handleFitToWindow(): void {
    if (this.table && this.renderer) {
      // Re-render with fitColumns layout
      this.renderer.setLayout('fitColumns');
      this.emit('layoutChange', { layout: 'fitColumns' });
    }
  }

  /**
   * Show temporary notification to user
   */
  private showNotification(message: string, type: 'success' | 'error' = 'success'): void {
    if (!this.container) return;

    const notification = document.createElement('div');
    notification.className = `table-notification table-notification-${type}`;
    notification.textContent = message;
    notification.style.cssText = `
      position: fixed;
      bottom: 20px;
      right: 20px;
      padding: 12px 20px;
      background: ${type === 'success' ? '#4caf50' : '#f44336'};
      color: white;
      border-radius: 4px;
      box-shadow: 0 2px 8px rgba(0,0,0,0.2);
      z-index: 10000;
      font-size: 14px;
      animation: slideIn 0.3s ease-out;
    `;

    // Add to body
    document.body.appendChild(notification);

    // Remove after 3 seconds
    setTimeout(() => {
      notification.style.animation = 'slideOut 0.3s ease-in';
      setTimeout(() => {
        if (notification.parentNode) {
          document.body.removeChild(notification);
        }
      }, 300);
    }, 3000);
  }

  /**
   * Handle Markdown export
   */
  private handleMarkdownExport(): void {
    const results = this.getResultsData();
    if (!this.clipboardManager || !this.table || !results) {
      return;
    }

    const headers = results.head?.vars || [];
    const data = this.getExportData(headers);
    const markdown = this.clipboardManager.formatAsMarkdown(data, headers);

    this.clipboardManager.copyToClipboard(markdown).then((success) => {
      if (success) {
        this.showNotification('Copied as Markdown', 'success');
        this.emit('copy', { format: 'markdown', success: true });
      } else {
        console.error('Failed to copy markdown to clipboard');
        this.showNotification('Failed to copy to clipboard', 'error');
        this.emit('copy', { format: 'markdown', success: false, error: 'Failed to copy to clipboard' });
      }
    }).catch((error) => {
      console.error('Error copying markdown to clipboard:', error);
      this.showNotification('Failed to copy to clipboard', 'error');
      this.emit('copy', { format: 'markdown', success: false, error: error.message });
    });
  }

  /**
   * Handle CSV export to clipboard
   */
  private handleCsvExport(): void {
    const results = this.getResultsData();
    if (!this.clipboardManager || !this.table || !results) {
      return;
    }

    const headers = results.head?.vars || [];
    const data = this.getExportData(headers);
    const csv = this.clipboardManager.formatAsCSV(data, headers);

    this.clipboardManager.copyToClipboard(csv).then((success) => {
      if (success) {
        this.showNotification('Copied as CSV', 'success');
        this.emit('copy', { format: 'csv', success: true });
      } else {
        console.error('Failed to copy CSV to clipboard');
        this.showNotification('Failed to copy to clipboard', 'error');
        this.emit('copy', { format: 'csv', success: false, error: 'Failed to copy to clipboard' });
      }
    }).catch((error) => {
      console.error('Error copying CSV to clipboard:', error);
      this.showNotification('Failed to copy to clipboard', 'error');
      this.emit('copy', { format: 'csv', success: false, error: error.message });
    });
  }

  /**
   * Handle TSV export to clipboard
   */
  private handleTsvExport(): void {
    const results = this.getResultsData();
    if (!this.clipboardManager || !this.table || !results) {
      return;
    }

    const headers = results.head?.vars || [];
    const data = this.getExportData(headers);
    const tsv = this.clipboardManager.formatAsTSV(data, headers);

    this.clipboardManager.copyToClipboard(tsv).then((success) => {
      if (success) {
        this.showNotification('Copied as TSV', 'success');
        this.emit('copy', { format: 'tsv', success: true });
      } else {
        console.error('Failed to copy TSV to clipboard');
        this.showNotification('Failed to copy to clipboard', 'error');
        this.emit('copy', { format: 'tsv', success: false, error: 'Failed to copy to clipboard' });
      }
    }).catch((error) => {
      console.error('Error copying TSV to clipboard:', error);
      this.showNotification('Failed to copy to clipboard', 'error');
      this.emit('copy', { format: 'tsv', success: false, error: error.message });
    });
  }

  /**
   * Get export data respecting the active search filter.
   *
   * Only rows that are currently visible in the table (i.e. that pass the
   * search filter) are exported. Columns are emitted in the order of
   * `headers` (the SPARQL projection) so values always line up with the
   * header row, even for unbound variables.
   */
  private getExportData(headers?: string[]): string[][] {
    if (!this.table) {
      return [];
    }

    // Tabulator 5+/6: getData('active') returns only rows passing the filters.
    // (getDataFiltered() no longer exists, so relying on it silently exported
    // every row.)
    const rows: Record<string, unknown>[] = this.table.getData('active') || [];

    return rows.map((rowObj) => {
      // Prefer the projection order; fall back to the row's own keys when a
      // bindingSetAdapter has renamed the fields.
      const projected = (headers || []).filter((key) => key in rowObj);
      const keys = projected.length > 0
        ? projected
        : Object.keys(rowObj).filter((key) => !key.startsWith('_'));

      return keys.map((key) => {
        const value = rowObj[key];
        if (value && typeof value === 'object' && 'value' in value) {
          return (value as { value: string }).value || '';
        }
        return value === undefined || value === null ? '' : String(value);
      });
    });
  }

  /**
   * Generate filename with timestamp
   */
  private generateFilename(): string {
    const now = new Date();
    const year = now.getFullYear();
    const month = String(now.getMonth() + 1).padStart(2, '0');
    const day = String(now.getDate()).padStart(2, '0');
    const hours = String(now.getHours()).padStart(2, '0');
    const minutes = String(now.getMinutes()).padStart(2, '0');
    const seconds = String(now.getSeconds()).padStart(2, '0');
    
    return `sparql-results-${year}${month}${day}-${hours}${minutes}${seconds}.csv`;
  }

  /**
   * Attach the keyboard handler for copy and Escape. It is added to the
   * document once per plugin, not once per draw, and removed in destroy().
   */
  private attachKeyboardHandlers(): void {
    if (this.keydownHandler) return;
    this.keydownHandler = (e: KeyboardEvent) => this.handleKeydown(e);
    document.addEventListener('keydown', this.keydownHandler);
  }

  private detachKeyboardHandlers(): void {
    if (!this.keydownHandler) return;
    document.removeEventListener('keydown', this.keydownHandler);
    this.keydownHandler = null;
  }

  /**
   * Whether a key press may act on the selected cells: the table is on the
   * page, focus is not in a text field (or an editor), and the user
   * has not selected text with the mouse, which the browser copies itself.
   */
  private ownsKeyboard(): boolean {
    if (!this.cellSelection?.hasSelection()) return false;
    if (!this.container || !this.container.isConnected) return false;
    const active = document.activeElement as HTMLElement | null;
    if (active) {
      const tag = active.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || active.isContentEditable) {
        return false;
      }
    }
    const selection = typeof window.getSelection === 'function' ? window.getSelection() : null;
    if (selection && !selection.isCollapsed && selection.toString() !== '') return false;
    return true;
  }

  private handleKeydown(e: KeyboardEvent): void {
    // Ctrl+C or Cmd+C
    if ((e.ctrlKey || e.metaKey) && !e.altKey && (e.key === 'c' || e.key === 'C') && !e.shiftKey) {
      if (!this.ownsKeyboard() || !this.cellSelection) return;
      e.preventDefault();
      const text = this.cellSelection.getSelectionAsText();
      this.clipboardManager?.copyToClipboard(text).then((success) => {
        if (success) {
          this.emit('clipboardCopy', { format: 'tsv', success: true });
        }
      });
    }
    // Escape to clear selection
    else if (e.key === 'Escape') {
      if (this.ownsKeyboard()) {
        this.clearSelection();
      }
    }
  }

  /**
   * Handle search filter
   */
  private handleSearch(searchTerm: string): void {
    if (!this.renderer) {
      return;
    }

    // Apply filter
    const filteredCount = this.renderer.applySearchFilter(searchTerm);
    const totalCount = this.renderer.getTotalRowCount();

    // Update search control display
    if (this.searchControl) {
      this.searchControl.updateRowCount(filteredCount, totalCount);
    }

    // Update config
    if (!this.config.displayConfig) {
      this.config.displayConfig = {};
    }
    // Kept for redraws of this result only; a new result starts without a
    // search, so the term is not saved.
    this.config.displayConfig.lastSearch = searchTerm;

    // Emit event
    this.emit('search', { searchTerm, filteredCount, totalCount });
  }

  /**
   * Handle Ctrl+click (or Cmd+click) on a URI link: show the triples where the
   * URI is the subject (or, with Shift held, the object) in the yasr describe
   * panel, or in the plugin's own modal on older yasr versions.
   */
  private handleUriCtrlClick(uri: string, direction: ResourceDirection = 'subject'): void {
    this.runResourceQuery(uri, direction);
  }

  /**
   * Handle right-click on a URI link: show a context menu with URI actions.
   */
  private handleUriContextMenu(uri: string, x: number, y: number): void {
    this.removeUriContextMenu();
    // Focus returns here when the menu closes from the keyboard (the link,
    // when the menu was opened with the Menu key or Shift+F10).
    const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;

    const menu = document.createElement('div');
    menu.className = 'table-uri-context-menu';
    menu.setAttribute('role', 'menu');
    menu.style.position = 'fixed';
    menu.style.left = `${x}px`;
    menu.style.top = `${y}px`;
    menu.style.zIndex = '10001';

    const addItem = (label: string, onClick: () => void, options: { disabled?: boolean; shortcut?: string; title?: string } = {}) => {
      const { disabled = false, shortcut, title } = options;
      const item = document.createElement('button');
      item.className = 'table-uri-context-menu-item';
      item.setAttribute('role', 'menuitem');
      item.disabled = disabled;
      if (title) {
        item.title = title;
      }

      const labelEl = document.createElement('span');
      labelEl.className = 'table-uri-context-menu-label';
      labelEl.textContent = label;
      item.appendChild(labelEl);

      if (shortcut) {
        const shortcutEl = document.createElement('span');
        shortcutEl.className = 'table-uri-context-menu-shortcut';
        shortcutEl.textContent = shortcut;
        item.appendChild(shortcutEl);
      }

      item.addEventListener('click', () => {
        this.removeUriContextMenu();
        if (!disabled) {
          onClick();
        }
      });
      menu.appendChild(item);
    };

    const addSeparator = () => {
      const sep = document.createElement('div');
      sep.className = 'table-uri-context-menu-separator';
      sep.setAttribute('role', 'separator');
      menu.appendChild(sep);
    };

    const href = this.config.uriHrefAdapter ? this.config.uriHrefAdapter(uri) : uri;
    addItem('Open link', () => {
      window.open(href, '_blank', 'noopener,noreferrer');
    });
    addItem('Copy URI', () => this.copyUri(uri), {
      title: 'Copy the full URI to the clipboard',
    });

    addSeparator();

    const isMac = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform || '');
    const mod = isMac ? '⌘' : 'Ctrl';

    addItem('Triples as subject', () => this.runResourceQuery(uri, 'subject'), {
      shortcut: `${mod}+Click`,
      title: 'Show all triples where this resource is the subject, without replacing the current results',
    });
    addItem('Triples as object', () => this.runResourceQuery(uri, 'object'), {
      shortcut: `${mod}+Shift+Click`,
      title: 'Show all triples where this resource is the object, without replacing the current results',
    });

    addSeparator();

    const hasYasqe = this.hasYasqeInterface();
    const noYasqeTitle = 'Not available: the query editor could not be reached from this results view';
    addItem('Triples as subject (new query)', () => this.runResourceAsMainQuery(uri, 'subject'), {
      disabled: !hasYasqe,
      title: hasYasqe ? 'Replace the current query with this query and run it' : noYasqeTitle,
    });
    addItem('Triples as object (new query)', () => this.runResourceAsMainQuery(uri, 'object'), {
      disabled: !hasYasqe,
      title: hasYasqe ? 'Replace the current query with this query and run it' : noYasqeTitle,
    });

    document.body.appendChild(menu);
    this.uriContextMenu = menu;

    // Keep the menu inside the viewport
    const rect = menu.getBoundingClientRect();
    if (rect.right > window.innerWidth) {
      menu.style.left = `${Math.max(0, window.innerWidth - rect.width - 4)}px`;
    }
    if (rect.bottom > window.innerHeight) {
      menu.style.top = `${Math.max(0, window.innerHeight - rect.height - 4)}px`;
    }

    // Keyboard: focus moves into the menu, arrows/Home/End move between the
    // items, Escape and Tab close it (focus goes back to the link).
    const items = (): HTMLButtonElement[] =>
      Array.from(menu.querySelectorAll<HTMLButtonElement>('.table-uri-context-menu-item:not([disabled])'));
    const closeAndRefocus = () => {
      this.removeUriContextMenu();
      if (opener && opener.isConnected && opener !== document.body) opener.focus();
    };
    menu.addEventListener('keydown', (e: KeyboardEvent) => {
      const list = items();
      const index = list.indexOf(document.activeElement as HTMLButtonElement);
      if (e.key === 'ArrowDown') {
        e.preventDefault();
        list[(index + 1) % list.length]?.focus();
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        list[(index - 1 + list.length) % list.length]?.focus();
      } else if (e.key === 'Home') {
        e.preventDefault();
        list[0]?.focus();
      } else if (e.key === 'End') {
        e.preventDefault();
        list[list.length - 1]?.focus();
      } else if (e.key === 'Escape' || e.key === 'Tab') {
        e.preventDefault();
        e.stopPropagation();
        closeAndRefocus();
      }
    });
    items()[0]?.focus();

    // Close menu on click outside, and when the page or the table scrolls
    // (the menu is fixed and would stay behind).
    const closeOnClickOutside = (e: MouseEvent) => {
      if (!menu.contains(e.target as Node)) {
        this.removeUriContextMenu();
      }
    };
    const closeOnScroll = (e: Event) => {
      const target = e.target;
      if (!(target instanceof Node) || !menu.contains(target)) this.removeUriContextMenu();
    };
    const closeOnEscape = (e: KeyboardEvent) => {
      if (e.key === 'Escape') closeAndRefocus();
    };

    // Use setTimeout so the current click that opened the menu doesn't close it
    const timer = setTimeout(() => {
      document.addEventListener('click', closeOnClickOutside);
    }, 0);
    window.addEventListener('scroll', closeOnScroll, true);
    document.addEventListener('keydown', closeOnEscape);
    this.uriContextMenuCleanup = () => {
      clearTimeout(timer);
      document.removeEventListener('click', closeOnClickOutside);
      window.removeEventListener('scroll', closeOnScroll, true);
      document.removeEventListener('keydown', closeOnEscape);
    };
  }

  /**
   * Copy a URI (the full IRI, not the prefixed form shown in the cell) to the clipboard.
   */
  private copyUri(uri: string): void {
    const clipboard = this.clipboardManager ?? new ClipboardManager();
    clipboard
      .copyToClipboard(uri)
      .then((success) => {
        this.showNotification(success ? 'URI copied' : 'Failed to copy to clipboard', success ? 'success' : 'error');
        this.emit('copy', success ? { format: 'uri', success: true } : { format: 'uri', success: false, error: 'Failed to copy to clipboard' });
      })
      .catch((error: any) => {
        console.error('Error copying URI to clipboard:', error);
        this.showNotification('Failed to copy to clipboard', 'error');
        this.emit('copy', { format: 'uri', success: false, error: error?.message });
      });
  }

  /**
   * Remove the URI context menu from the DOM.
   */
  private removeUriContextMenu(): void {
    if (this.uriContextMenuCleanup) {
      this.uriContextMenuCleanup();
      this.uriContextMenuCleanup = null;
    }
    if (this.uriContextMenu) {
      this.uriContextMenu.remove();
      this.uriContextMenu = null;
    }
  }

  /**
   * Resolve the YASQE instance associated with this YASR.
   * YASR may hold a direct `yasqe` reference, or it may be wrapped inside a
   * YASGUI tab (`tab.yasqe`). Returns `null` if none is found.
   */
  private getYasqeInstance(): any | null {
    const yasr = this.yasr as any;
    if (yasr.yasqe) {
      return yasr.yasqe;
    }

    // yasgui/yasr integration: try to walk up to the tab's YASQE
    if (yasr.yasgui && yasr.yasgui.tab) {
      return yasr.yasgui.tab.yasqe || null;
    }

    // Some YASGUI versions expose the tab directly on yasr
    if (yasr.tab && yasr.tab.yasqe) {
      return yasr.tab.yasqe;
    }

    return null;
  }

  /**
   * Check whether the YASQE interface required to run a non-background query
   * is available.
   */
  private hasYasqeInterface(): boolean {
    const yasqe = this.getYasqeInstance();
    return !!(
      yasqe &&
      typeof yasqe.setValue === 'function' &&
      (typeof yasqe.query === 'function' || typeof yasqe.queryWasRequested === 'function')
    );
  }

  /**
   * Prefixes declared in the main YASQE query that produced this table.
   * Falls back to the prefixes YASR knows about when the editor can't be
   * reached.
   */
  private getQueryPrefixes(): PrefixMap {
    try {
      const yasqe = this.getYasqeInstance();
      if (yasqe && typeof yasqe.getPrefixesFromQuery === 'function') {
        return sanitizePrefixes(yasqe.getPrefixesFromQuery());
      }
      const yasr = this.yasr as any;
      if (typeof yasr.getPrefixes === 'function') {
        return sanitizePrefixes(yasr.getPrefixes());
      }
    } catch (error) {
      console.warn('yasgui-table-plugin: could not read query prefixes', error);
    }
    return {};
  }

  /**
   * Replace the YASQE editor value with the subject/object triples query for
   * `uri` and run it as the main query. Only runs when YASQE is available.
   */
  private runResourceAsMainQuery(uri: string, direction: ResourceDirection): void {
    const yasqe = this.getYasqeInstance();
    if (!yasqe || typeof yasqe.setValue !== 'function') {
      this.showNotification('YASQE interface not available', 'error');
      return;
    }

    const query = buildResourceQuery(uri, direction, this.getQueryPrefixes());
    yasqe.setValue(query);

    if (typeof yasqe.query === 'function') {
      yasqe.query();
    } else if (typeof yasqe.queryWasRequested === 'function') {
      yasqe.queryWasRequested();
    } else {
      this.showNotification('Unable to trigger query', 'error');
    }
  }

  /**
   * The endpoint of the tab, read from yasr's plain query link (legacy yasgui
   * has no other way to tell it).
   */
  private getEndpoint(): string | undefined {
    const getLink = (this.yasr.config as any)?.getPlainQueryLinkToEndpoint;
    if (typeof getLink !== 'function') return undefined;
    try {
      const link: string | undefined = getLink();
      if (!link) return undefined;
      const queryIndex = link.indexOf('?');
      return queryIndex < 0 ? link : link.slice(0, queryIndex);
    } catch {
      return undefined;
    }
  }

  /**
   * Run a query in the background: through yasr when it can (MatGUI, with
   * the tab's authentication and settings), otherwise (legacy yasgui) with a
   * plain request to the tab's endpoint.
   */
  private async executeBackgroundQuery(query: string, accept: string, signal: AbortSignal): Promise<unknown> {
    if (this.yasr.executeQuery) {
      return this.yasr.executeQuery(query, { acceptHeader: accept, signal });
    }
    const endpoint = this.getEndpoint();
    if (!endpoint) throw new Error('The endpoint of this tab is unknown');
    const response = await fetch(endpoint, {
      method: 'POST',
      headers: { Accept: accept, 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ query }).toString(),
      signal,
      mode: 'cors',
    });
    if (!response.ok) {
      const error = new Error(`HTTP ${response.status} from ${endpoint}`) as Error & { response?: Response };
      error.response = response;
      throw error;
    }
    return response;
  }

  /**
   * Show the triples where `uri` is the subject or the object.
   *
   * With the yasr host API this opens the shared describe panel
   * (`yasr.describe()`), which runs the query itself. Otherwise it runs a
   * background query and displays the result in the plugin's own (deprecated)
   * resource modal. `newHistory` is false when the modal itself asks for the
   * describe (a Ctrl+click inside it, or back/forward navigation), so its
   * history is kept.
   */
  private async runResourceQuery(uri: string, direction: ResourceDirection, newHistory = true): Promise<void> {
    if (hasHostDescribe(this.yasr)) {
      return this.describeWithHost(uri, direction, newHistory);
    }

    if (!this.yasr.executeQuery && !this.getEndpoint()) {
      this.showNotification('The endpoint of this tab is unknown: the triples cannot be fetched', 'error');
      return;
    }

    if (newHistory) {
      this.describeModal?.startHistory(uri, direction);
    }

    // Abort any previous resource query
    if (this.describeAbortController) {
      this.describeAbortController.abort();
    }
    const controller = new AbortController();
    this.describeAbortController = controller;

    const prefixes = this.getQueryPrefixes();
    const query = buildResourceQuery(uri, direction, prefixes);
    const view = { direction, prefixes };

    this.describeModal?.showLoading(uri, view);

    try {
      const response = await this.executeBackgroundQuery(query, 'text/turtle', controller.signal);

      if (controller.signal.aborted) {
        return;
      }

      const result = await parseDescribeResponse(response);

      if (controller.signal.aborted) {
        return;
      }

      this.describeModal?.showResults(uri, result, view);
      this.emit('describeQuery', { uri, direction, success: true, triples: result.triples.length });
    } catch (error: any) {
      if (error?.name === 'AbortError') {
        return;
      }
      console.error('yasgui-table-plugin: resource query failed', uri, direction, error);
      let raw = '';
      try {
        raw = typeof (error as any)?.response?.text === 'function'
          ? await (error as any).response.text()
          : '';
      } catch {
        raw = '';
      }
      this.describeModal?.showError(uri, error, raw, view);
      this.showNotification('Query for resource triples failed', 'error');
      this.emit('describeQuery', { uri, direction, success: false, error: error?.message || String(error) });
    } finally {
      if (this.describeAbortController === controller) {
        this.describeAbortController = null;
      }
    }
  }

  /**
   * Open `uri` in the yasr shared describe panel (host API).
   */
  private async describeWithHost(uri: string, direction: ResourceDirection, newHistory: boolean): Promise<void> {
    // A fallback query may still be running from before the host API appeared
    if (this.describeAbortController) {
      this.describeAbortController.abort();
      this.describeAbortController = null;
    }
    try {
      await this.yasr.describe!(uri, {
        direction: toHostDirection(direction),
        source: 'Table',
        newHistory,
      });
      this.emit('describeQuery', { uri, direction, success: true, panel: 'host' });
    } catch (error: any) {
      console.error('yasgui-table-plugin: describe panel failed', uri, direction, error);
      this.showNotification('Could not show the resource triples', 'error');
      this.emit('describeQuery', {
        uri,
        direction,
        success: false,
        error: error?.message || String(error),
        panel: 'host',
      });
    }
  }
}

export default TablePlugin;