/**
 * Focus keeper: the focus stays on a link when the virtual rows are redrawn.
 */
import { keepFocusInRows, FocusKeeperTable } from '../../../src/features/focus-keeper';

function buildTable(rowCount: number) {
  const root = document.createElement('div');
  root.className = 'tabulator';
  const body = document.createElement('div');
  body.className = 'tabulator-table';
  root.appendChild(body);
  const rows = Array.from({ length: rowCount }, (_, i) => {
    const row = document.createElement('div');
    row.className = 'tabulator-row';
    row.innerHTML =
      `<div class="tabulator-cell" tabulator-field="v"><a href="http://example.org/${i}">r${i}</a></div>` +
      `<div class="tabulator-cell" tabulator-field="n">${i}</div>`;
    body.appendChild(row);
    return row;
  });
  document.body.appendChild(root);
  const scrollToRow = jest.fn(async (row: { getElement(): HTMLElement }) => {
    body.appendChild(row.getElement());
  });
  const table: FocusKeeperTable = {
    getRows: () => rows.map((row) => ({ getElement: () => row })),
    scrollToRow: scrollToRow as unknown as FocusKeeperTable['scrollToRow'],
  };
  return { root, body, rows, table, scrollToRow };
}

const nextFrame = () => new Promise((resolve) => requestAnimationFrame(() => resolve(undefined)));
const flush = async () => {
  await Promise.resolve();
  await nextFrame();
  await Promise.resolve();
};

/** What a redraw does: the focused row leaves the document and the focus falls back to the body. */
function redraw(body: HTMLElement, rows: HTMLElement[], keep: HTMLElement[]) {
  const focused = document.activeElement as HTMLElement;
  focused.dispatchEvent(new FocusEvent('focusout', { bubbles: true, relatedTarget: null }));
  focused.blur();
  rows.forEach((row) => row.remove());
  keep.forEach((row) => body.appendChild(row));
}

describe('keepFocusInRows', () => {
  afterEach(() => {
    document.body.innerHTML = '';
  });

  it('puts the focus back on the same link when its row is drawn again', async () => {
    const { root, body, rows, table } = buildTable(5);
    const stop = keepFocusInRows(table, root);
    const link = rows[3].querySelector('a')!;
    link.focus();

    redraw(body, rows, rows);
    await flush();

    expect(document.activeElement).toBe(link);
    stop();
  });

  it('scrolls a row that is no longer drawn back into view before focusing it', async () => {
    const { root, body, rows, table, scrollToRow } = buildTable(5);
    const stop = keepFocusInRows(table, root);
    const link = rows[4].querySelector('a')!;
    link.focus();

    redraw(body, rows, rows.slice(0, 2));
    await flush();

    expect(scrollToRow).toHaveBeenCalledTimes(1);
    expect(document.activeElement).toBe(link);
    stop();
  });

  it('leaves the focus alone when it is moved out of the table on purpose', async () => {
    const { root, body, rows, table } = buildTable(3);
    const outside = document.createElement('button');
    document.body.appendChild(outside);
    const stop = keepFocusInRows(table, root);
    rows[1].querySelector('a')!.focus();
    outside.focus();

    rows.forEach((row) => row.remove());
    rows.forEach((row) => body.appendChild(row));
    await flush();

    expect(document.activeElement).toBe(outside);
    stop();
  });

  it('does not take the focus back after a click away and a later redraw', async () => {
    const { root, body, rows, table } = buildTable(3);
    const stop = keepFocusInRows(table, root);
    const link = rows[1].querySelector('a')!;
    link.focus();
    link.dispatchEvent(new FocusEvent('focusout', { bubbles: true, relatedTarget: null }));
    link.blur();

    const now = performance.now();
    jest.spyOn(performance, 'now').mockReturnValue(now + 1000);
    rows.forEach((row) => row.remove());
    rows.forEach((row) => body.appendChild(row));
    await flush();

    expect(document.activeElement).toBe(document.body);
    (performance.now as jest.Mock).mockRestore();
    stop();
  });
});
