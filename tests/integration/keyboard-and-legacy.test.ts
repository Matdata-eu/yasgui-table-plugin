/**
 * Keyboard access (#75), the copy key handler (#73) and legacy yasgui (#74).
 */

import TablePlugin from '../../src/TablePlugin';
import { SparqlResults } from '../../src/types/sparql';
import { CellSelection } from '../../src/features/cell-selection';
import { wireDisclosure } from '../../src/utils/dropdown-manager';
import { applyTableSemantics } from '../../src/table-renderer';
import { HelpReferenceControl } from '../../src/controls/help-reference-control';

jest.mock('tabulator-tables', () => ({
  TabulatorFull: jest.fn().mockImplementation((element: HTMLElement, config: any) => {
    const tabulatorDiv = document.createElement('div');
    tabulatorDiv.className = 'tabulator';
    element?.appendChild(tabulatorDiv);
    return {
      on: jest.fn().mockReturnThis(),
      off: jest.fn(),
      setData: jest.fn(),
      setFilter: jest.fn(),
      clearFilter: jest.fn(),
      setColumns: jest.fn(),
      redraw: jest.fn(),
      getColumns: jest.fn().mockReturnValue([]),
      getRows: jest.fn().mockReturnValue([]),
      getData: jest.fn().mockReturnValue(config?.data || []),
      getDataCount: jest.fn().mockReturnValue((config?.data || []).length),
      destroy: jest.fn(),
    };
  }),
}));

const IRI = 'http://example.org/subject';

const results: SparqlResults = {
  head: { vars: ['subject'] },
  results: { bindings: [{ subject: { type: 'uri', value: IRI } }] },
};

function legacyYasr(extra: Record<string, unknown> = {}): any {
  const resultsEl = document.createElement('div');
  document.body.appendChild(resultsEl);
  return { results, resultsEl, config: { pluginsOptions: {} }, ...extra };
}

afterEach(() => {
  document.body.innerHTML = '';
  jest.restoreAllMocks();
  localStorage.clear();
});

describe('copy key handler (#73)', () => {
  it('adds one document keydown listener per plugin, not one per draw, and removes it on destroy', async () => {
    const add = jest.spyOn(document, 'addEventListener');
    const remove = jest.spyOn(document, 'removeEventListener');
    const plugin = new TablePlugin(legacyYasr());
    await plugin.draw();
    await plugin.draw();
    await plugin.draw();
    expect(add.mock.calls.filter((c) => c[0] === 'keydown' && c[1] === (plugin as any).keydownHandler)).toHaveLength(1);

    plugin.destroy();
    expect(remove.mock.calls.some((c) => c[0] === 'keydown')).toBe(true);
  });

  function pluginWithSelection(): any {
    const plugin = new TablePlugin(legacyYasr()) as any;
    plugin.container = document.createElement('div');
    document.body.appendChild(plugin.container);
    plugin.cellSelection = { hasSelection: () => true, getSelectionAsText: () => 'cell', destroy: jest.fn() };
    plugin.clipboardManager = { copyToClipboard: jest.fn().mockResolvedValue(true) };
    return plugin;
  }

  function pressCtrlC(): KeyboardEvent {
    const event = new KeyboardEvent('keydown', { key: 'c', ctrlKey: true, cancelable: true, bubbles: true });
    document.dispatchEvent(event);
    return event;
  }

  it('copies the selected cells with Ctrl+C', () => {
    const plugin = pluginWithSelection();
    plugin.attachKeyboardHandlers();
    const event = pressCtrlC();
    expect(event.defaultPrevented).toBe(true);
    expect(plugin.clipboardManager.copyToClipboard).toHaveBeenCalledWith('cell');
  });

  it('leaves Ctrl+C alone while focus is in a text field or editor', () => {
    const plugin = pluginWithSelection();
    plugin.attachKeyboardHandlers();
    const textarea = document.createElement('textarea');
    document.body.appendChild(textarea);
    textarea.focus();
    const event = pressCtrlC();
    expect(event.defaultPrevented).toBe(false);
    expect(plugin.clipboardManager.copyToClipboard).not.toHaveBeenCalled();
  });

  it('leaves Ctrl+C alone when text is selected with the mouse', () => {
    const plugin = pluginWithSelection();
    plugin.attachKeyboardHandlers();
    const p = document.createElement('p');
    p.textContent = 'part of a cell';
    document.body.appendChild(p);
    const range = document.createRange();
    range.selectNodeContents(p);
    window.getSelection()!.removeAllRanges();
    window.getSelection()!.addRange(range);
    const event = pressCtrlC();
    expect(event.defaultPrevented).toBe(false);
    window.getSelection()!.removeAllRanges();
  });

  it('removes the document click listener of a cell selection on destroy', () => {
    const remove = jest.spyOn(document, 'removeEventListener');
    const table: any = { on: jest.fn(), getColumns: () => [] };
    const selection = new CellSelection(table);
    selection.destroy();
    expect(remove.mock.calls.some((c) => c[0] === 'click')).toBe(true);
  });

  it('does not open an empty dialog for an unbound cell', () => {
    const plugin = new TablePlugin(legacyYasr()) as any;
    plugin.contentModal = { show: jest.fn() };
    const onDblClick = (plugin.renderer as any).onCellDblClick;
    onDblClick({ getValue: () => undefined });
    expect(plugin.contentModal.show).not.toHaveBeenCalled();
    onDblClick({ getValue: () => ({ type: 'literal', value: 'x' }) });
    expect(plugin.contentModal.show).toHaveBeenCalledWith('x', 'Cell content');
  });
});

describe('toolbar dropdowns from the keyboard (#75)', () => {
  function setup() {
    const trigger = document.createElement('button');
    trigger.textContent = 'Copy';
    const panel = document.createElement('div');
    panel.setAttribute('role', 'menu');
    const a = document.createElement('button');
    a.textContent = 'A';
    const b = document.createElement('button');
    b.textContent = 'B';
    panel.append(a, b);
    document.body.append(trigger, panel);
    let open = false;
    wireDisclosure(trigger, panel, {
      label: 'Copy table',
      isOpen: () => open,
      open: () => {
        open = true;
      },
      close: () => {
        open = false;
      },
    });
    return { trigger, panel, a, b, isOpen: () => open };
  }

  it('is a disclosure with a labelled group, not a menu of plain buttons', () => {
    const { trigger, panel } = setup();
    expect(panel.getAttribute('role')).toBe('group');
    expect(panel.getAttribute('aria-label')).toBe('Copy table');
    expect(trigger.getAttribute('aria-controls')).toBe(panel.id);
    expect(trigger.getAttribute('aria-expanded')).toBe('false');
    expect(trigger.hasAttribute('aria-haspopup')).toBe(false);
  });

  it('opens with Arrow Down, moves with the arrows and closes with Escape back on the trigger', () => {
    const { trigger, a, b, isOpen } = setup();
    trigger.focus();
    trigger.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }));
    expect(isOpen()).toBe(true);
    expect(document.activeElement).toBe(a);
    a.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }));
    expect(document.activeElement).toBe(b);
    b.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }));
    expect(document.activeElement).toBe(a);
    a.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    expect(isOpen()).toBe(false);
    expect(document.activeElement).toBe(trigger);
  });
});

describe('table semantics and keyboard sorting (#75)', () => {
  function tabulatorDom(): HTMLElement {
    const root = document.createElement('div');
    root.setAttribute('role', 'grid');
    root.innerHTML = `
      <div class="tabulator-header"><div class="tabulator-col tabulator-sortable" role="columnheader" tabindex="-1">name</div></div>
      <div class="tabulator-tableholder" tabindex="0"><div class="tabulator-table" role="rowgroup">
        <div class="tabulator-row" role="row"><div class="tabulator-cell" role="gridcell">a</div></div>
      </div></div>`;
    document.body.appendChild(root);
    return root;
  }

  it('marks Tabulator up as a table', () => {
    const root = tabulatorDom();
    applyTableSemantics(root);
    expect(root.getAttribute('role')).toBe('table');
    expect(root.querySelector('.tabulator-tableholder')!.getAttribute('role')).toBe('rowgroup');
    expect(root.querySelector('.tabulator-table')!.hasAttribute('role')).toBe(false);
    expect(root.querySelector('.tabulator-cell')!.getAttribute('role')).toBe('cell');
  });

  it('lets a sortable header be focused and sorted with Enter or Space', () => {
    const root = tabulatorDom();
    applyTableSemantics(root);
    const header = root.querySelector<HTMLElement>('.tabulator-col')!;
    const click = jest.fn();
    header.addEventListener('click', click);
    expect(header.getAttribute('tabindex')).toBe('0');
    header.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    header.dispatchEvent(new KeyboardEvent('keydown', { key: ' ', bubbles: true }));
    expect(click).toHaveBeenCalledTimes(2);
  });
});

describe('URI menu from the keyboard (#75)', () => {
  it('takes focus, moves with the arrows, and returns focus to the link on Escape', () => {
    const plugin = new TablePlugin(legacyYasr()) as any;
    const link = document.createElement('a');
    link.href = IRI;
    document.body.appendChild(link);
    link.focus();
    plugin.handleUriContextMenu(IRI, 10, 10);
    const menu = document.querySelector<HTMLElement>('.table-uri-context-menu')!;
    const items = Array.from(menu.querySelectorAll<HTMLButtonElement>('.table-uri-context-menu-item:not([disabled])'));
    expect(document.activeElement).toBe(items[0]);
    menu.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }));
    expect(document.activeElement).toBe(items[1]);
    menu.dispatchEvent(new KeyboardEvent('keydown', { key: 'End', bubbles: true }));
    expect(document.activeElement).toBe(items[items.length - 1]);
    menu.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    expect(document.querySelector('.table-uri-context-menu')).toBeNull();
    expect(document.activeElement).toBe(link);
  });

  it('closes when the page scrolls', () => {
    const plugin = new TablePlugin(legacyYasr()) as any;
    plugin.handleUriContextMenu(IRI, 10, 10);
    window.dispatchEvent(new Event('scroll'));
    expect(document.querySelector('.table-uri-context-menu')).toBeNull();
  });
});

describe('quick reference dialog (#75)', () => {
  it('returns focus to the help button when it closes', () => {
    const control = new HelpReferenceControl();
    document.body.appendChild(control.getElement());
    const button = control.getElement().querySelector('button')!;
    button.focus();
    button.click();
    const dialog = document.querySelector('[role="dialog"]')!;
    expect(dialog.getAttribute('aria-modal')).toBe('true');
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    expect(document.querySelector('[role="dialog"]')).toBeNull();
    expect(document.activeElement).toBe(button);
  });
});

describe('legacy yasgui (#74)', () => {
  it('reads options under "Table" or "table"', () => {
    const yasr = legacyYasr();
    yasr.config.pluginsOptions = { table: { displayConfig: { showDatatypes: true }, persistenceEnabled: false } };
    expect(new TablePlugin(yasr).getConfig().displayConfig!.showDatatypes).toBe(true);
  });

  it('without yasr.executeQuery, sends the describe query straight to the tab endpoint', async () => {
    const fetchMock = jest.fn().mockResolvedValue({
      ok: true,
      status: 200,
      text: () => Promise.resolve(`<${IRI}> <http://www.w3.org/2000/01/rdf-schema#label> "Subject" .`),
    });
    (global as any).fetch = fetchMock;
    const yasr = legacyYasr();
    yasr.config.getPlainQueryLinkToEndpoint = () => 'https://example.test/sparql?query=SELECT';
    const plugin = new TablePlugin(yasr) as any;
    await plugin.draw();
    const showResults = jest.spyOn(plugin.describeModal, 'showResults');
    await plugin.runResourceQuery(IRI, 'subject');
    expect(fetchMock).toHaveBeenCalledWith('https://example.test/sparql', expect.objectContaining({ method: 'POST' }));
    expect(String(fetchMock.mock.calls[0][1].body)).toContain('query=');
    expect(showResults).toHaveBeenCalled();
    expect((showResults.mock.calls[0] as any[])[1].triples).toHaveLength(1);
    delete (global as any).fetch;
  });

  it('registers in place of the built-in "table" plugin, and as "Table" elsewhere', () => {
    const load = (plugins: Record<string, unknown>) => {
      const registerPlugin = jest.fn();
      (window as any).Yasgui = { Yasr: { registerPlugin, plugins } };
      jest.isolateModules(() => {
        require('../../src/index');
      });
      delete (window as any).Yasgui;
      return registerPlugin.mock.calls.map((c) => c[0]);
    };
    expect(load({ table: {}, response: {} })).toEqual(['table']);
    expect(load({ Response: {} })).toEqual(['Table']);
  });
});
