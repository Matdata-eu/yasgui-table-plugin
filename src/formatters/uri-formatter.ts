/**
 * URI Formatter
 * Formats URI bindings with full or abbreviated display
 */

import { SparqlBinding } from '../types/sparql';
import { PrefixResolver } from '../parsers/prefix-resolver';
import { CellComponent } from '../types/tabulator';

export interface UriFormatterCallbacks {
  /**
   * Called when the user Ctrl+clicks (or Cmd+clicks) a URI link.
   * `direction` is `'object'` when Shift is held as well, `'subject'` otherwise.
   */
  onUriCtrlClick?: (uri: string, direction: 'subject' | 'object') => void;
  /** Called when the user right-clicks a URI link; return true to allow the default browser menu. */
  onUriContextMenu?: (uri: string, x: number, y: number) => void;
}

/**
 * Where the URI formatter gets labels from when "Labels" is on.
 */
export interface UriLabelSource {
  /** The label of `iri`, or undefined; an unknown IRI is looked up. */
  label(iri: string): string | undefined;
  /** Whether the label of `iri` is known (found, or known to be missing). */
  isKnown(iri: string): boolean;
}

/** Text of a cell that shows the label of `uri`, and its tooltip. */
export function labelTooltip(label: string, uri: string): string {
  return `${label}\n${uri}`;
}

export class UriFormatter {
  private prefixResolver: PrefixResolver;
  private displayMode: 'full' | 'abbreviated';
  private uriHrefAdapter?: (uri: string) => string;
  private callbacks: UriFormatterCallbacks;
  private labelSource: UriLabelSource | null = null;

  constructor(
    prefixResolver: PrefixResolver,
    displayMode: 'full' | 'abbreviated' = 'full',
    uriHrefAdapter?: (uri: string) => string,
    callbacks?: UriFormatterCallbacks
  ) {
    this.prefixResolver = prefixResolver;
    this.displayMode = displayMode;
    this.uriHrefAdapter = uriHrefAdapter;
    this.callbacks = callbacks || {};
  }

  /**
   * Format URI binding for display
   */
  format(cell: CellComponent): string | HTMLElement {
    const binding = cell.getValue() as SparqlBinding | undefined;

    if (!binding || binding.type !== 'uri') {
      return '';
    }

    const uri = binding.value;
    // Only abbreviate when displayMode is 'abbreviated'
    const displayText =
      this.displayMode === 'abbreviated' ? this.prefixResolver.abbreviate(uri) : uri;

    // Apply uriHrefAdapter if provided, otherwise use the raw URI as href
    const href = this.uriHrefAdapter ? this.uriHrefAdapter(uri) : uri;

    // Create link element
    const link = document.createElement('a');
    link.href = href;
    link.textContent = displayText;
    link.className = 'table-uri-link';
    link.target = '_blank';
    link.rel = 'noopener noreferrer';
    link.title = uri; // Always show full URI on hover

    // Labels on: show the label, keep the IRI as the link, the tooltip and
    // the Ctrl+click target. A label that is still being looked up is filled
    // in later (see TableRenderer.applyLabels).
    if (this.labelSource) {
      const label = this.labelSource.label(uri);
      if (label) {
        link.textContent = label;
        link.title = labelTooltip(label, uri);
        link.classList.add('table-uri-labelled');
      } else if (!this.labelSource.isKnown(uri)) {
        link.dataset.labelPending = uri;
      }
    }

    // Prevent link from interfering with table interactions
    link.addEventListener('click', (e) => {
      e.stopPropagation();

      // Ctrl+click (or Cmd+click on macOS): background query for the triples
      // where this URI is the subject. Add Shift for triples where it is the object.
      if (e.ctrlKey || e.metaKey) {
        e.preventDefault();
        if (this.callbacks.onUriCtrlClick) {
          this.callbacks.onUriCtrlClick(uri, e.shiftKey ? 'object' : 'subject');
        }
      }
    });

    // Right-click context menu for additional URI actions
    link.addEventListener('contextmenu', (e) => {
      e.preventDefault();
      e.stopPropagation();
      if (this.callbacks.onUriContextMenu) {
        // Opened from the keyboard (Menu key, Shift+F10) the event has no
        // pointer position: place the menu under the link.
        let { clientX: x, clientY: y } = e;
        if (x === 0 && y === 0) {
          const rect = link.getBoundingClientRect();
          x = rect.left;
          y = rect.bottom;
        }
        this.callbacks.onUriContextMenu(uri, x, y);
      }
    });

    return link;
  }

  /**
   * Update display mode
   */
  setDisplayMode(mode: 'full' | 'abbreviated'): void {
    this.displayMode = mode;
  }

  /**
   * Get current display mode
   */
  getDisplayMode(): 'full' | 'abbreviated' {
    return this.displayMode;
  }

  /**
   * Update URI href adapter
   */
  setUriHrefAdapter(adapter: ((uri: string) => string) | undefined): void {
    this.uriHrefAdapter = adapter;
  }

  /**
   * Show labels from `source` instead of IRIs, or the IRIs again (null).
   */
  setLabelSource(source: UriLabelSource | null): void {
    this.labelSource = source;
  }

  getLabelSource(): UriLabelSource | null {
    return this.labelSource;
  }

  /**
   * Update URI interaction callbacks
   */
  setCallbacks(callbacks: UriFormatterCallbacks): void {
    this.callbacks = callbacks;
  }
}
