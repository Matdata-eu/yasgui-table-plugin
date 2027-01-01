/**
 * Focus Keeper
 *
 * The table renders only the rows near the visible area (virtual DOM). When
 * the keyboard focus moves to a link near the edge of those rows, the browser
 * scrolls it into view and Tabulator may redraw all rows: the focused link is
 * taken out of the document, the focus falls back to the page's body and the
 * next Tab starts rows earlier. This puts the focus back on the same link in
 * the same row once the rows are drawn again.
 */

/** The rows of a Tabulator table, as far as this module needs them. */
export interface FocusKeeperTable {
  getRows(): Array<{ getElement(): HTMLElement }>;
  scrollToRow(row: unknown, position?: string, ifVisible?: boolean): Promise<void>;
}

interface FocusRecord {
  row: HTMLElement;
  field: string | null;
  index: number;
}

/** Time in ms between losing the focus and the redraw that caused it. */
const REDRAW_WINDOW = 250;

const FOCUSABLE = 'a[href], button, input, select, textarea, [tabindex]:not([tabindex="-1"])';

function focusIsLost(): boolean {
  const active = document.activeElement;
  return !active || active === document.body || active === document.documentElement;
}

function targetIn(record: FocusRecord): HTMLElement | null {
  const cell = record.field
    ? Array.from(record.row.querySelectorAll<HTMLElement>('.tabulator-cell')).find(
        (c) => c.getAttribute('tabulator-field') === record.field
      )
    : undefined;
  const scope = cell ?? record.row;
  return scope.querySelectorAll<HTMLElement>(FOCUSABLE)[record.index] ?? null;
}

/**
 * Keep the keyboard focus in the table's rows across redraws.
 * Returns a function that stops it.
 */
export function keepFocusInRows(table: FocusKeeperTable, root: HTMLElement): () => void {
  const body = root.querySelector<HTMLElement>('.tabulator-table');
  if (!body) return () => {};

  let current: FocusRecord | null = null;
  let lost: { record: FocusRecord; at: number } | null = null;

  const onFocusIn = (e: FocusEvent) => {
    lost = null;
    const target = e.target as HTMLElement;
    const row = target.closest<HTMLElement>('.tabulator-row');
    if (!row || !root.contains(row)) {
      current = null;
      return;
    }
    const cell = target.closest<HTMLElement>('.tabulator-cell');
    const scope = cell ?? row;
    current = {
      row,
      field: cell?.getAttribute('tabulator-field') ?? null,
      index: Array.from(scope.querySelectorAll<HTMLElement>(FOCUSABLE)).indexOf(target),
    };
  };

  const onFocusOut = (e: FocusEvent) => {
    // Focus that moves to another element, in the table or not, was moved on purpose.
    lost = !e.relatedTarget && current && current.index >= 0 ? { record: current, at: performance.now() } : null;
  };

  const restore = (record: FocusRecord) => {
    const target = record.row.isConnected ? targetIn(record) : null;
    if (target) {
      target.focus({ preventScroll: true });
      return;
    }
    // The row is no longer drawn: bring it back, then focus it.
    const rowComponent = table.getRows().find((r) => r.getElement() === record.row);
    if (!rowComponent) return;
    table
      .scrollToRow(rowComponent, 'nearest', false)
      .then(() => {
        if (focusIsLost()) targetIn(record)?.focus({ preventScroll: true });
      })
      .catch(() => {});
  };

  const observer = new MutationObserver(() => {
    if (!lost) return;
    const { record, at } = lost;
    if (performance.now() - at > REDRAW_WINDOW) {
      lost = null;
      return;
    }
    if (!focusIsLost()) return;
    // Wait for the redraw to finish (rows are removed and added in one go).
    requestAnimationFrame(() => {
      if (lost?.record !== record || !focusIsLost()) return;
      lost = null;
      restore(record);
    });
  });

  root.addEventListener('focusin', onFocusIn);
  root.addEventListener('focusout', onFocusOut);
  observer.observe(body, { childList: true });

  return () => {
    root.removeEventListener('focusin', onFocusIn);
    root.removeEventListener('focusout', onFocusOut);
    observer.disconnect();
  };
}
