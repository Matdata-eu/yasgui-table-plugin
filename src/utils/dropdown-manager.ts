/**
 * Dropdown Manager
 * Keeps a registry of all open dropdown controls so that opening one
 * automatically closes any other that is currently open, and clicking
 * anywhere outside the toolbar closes them all.
 */

interface Closeable {
  close(): void;
}

const registry: Set<Closeable> = new Set();
let listenerAttached = false;

function attachGlobalListener(): void {
  if (listenerAttached) return;
  listenerAttached = true;
  document.addEventListener('click', () => closeAllDropdowns());
  document.addEventListener('keydown', (e: KeyboardEvent) => {
    if (e.key === 'Escape') closeAllDropdowns();
  });
}

export function registerDropdown(instance: Closeable): void {
  registry.add(instance);
  attachGlobalListener();
}

export function closeAllDropdowns(): void {
  registry.forEach((d) => d.close());
}

let panelCounter = 0;

/** Buttons and fields in a panel that the arrow keys move between. */
function focusableItems(panel: HTMLElement): HTMLElement[] {
  return Array.from(
    panel.querySelectorAll<HTMLElement>('button:not([disabled]), input:not([disabled]), select:not([disabled])')
  );
}

export interface DisclosureOptions {
  /** Accessible name of the panel; defaults to the trigger's text. */
  label?: string;
  isOpen: () => boolean;
  open: () => void;
  close: () => void;
}

/**
 * Make a toolbar dropdown work from the keyboard as a disclosure: the trigger
 * names its panel (aria-controls, aria-expanded), the panel is a labelled
 * group rather than a menu (it holds plain buttons and fields), Arrow
 * Up/Down, Home and End move between its items, and Escape closes it and puts
 * focus back on the trigger. Opening with the keyboard moves focus into the
 * panel.
 */
export function wireDisclosure(trigger: HTMLButtonElement, panel: HTMLElement, options: DisclosureOptions): void {
  if (!panel.id) {
    panelCounter += 1;
    panel.id = `yasgui-table-panel-${panelCounter}`;
  }
  trigger.setAttribute('aria-controls', panel.id);
  trigger.removeAttribute('aria-haspopup');
  if (!trigger.hasAttribute('aria-expanded')) trigger.setAttribute('aria-expanded', 'false');
  panel.removeAttribute('role');
  panel.setAttribute('role', 'group');
  const label = options.label || trigger.textContent?.trim() || '';
  if (label && !panel.hasAttribute('aria-label')) panel.setAttribute('aria-label', label);

  const focusFirst = (): void => {
    const items = focusableItems(panel);
    items[0]?.focus();
  };

  // A click from the keyboard (Enter/Space) has detail 0: move into the panel.
  trigger.addEventListener('click', (e: MouseEvent) => {
    if (e.detail === 0 && options.isOpen()) {
      setTimeout(focusFirst, 0);
    }
  });

  trigger.addEventListener('keydown', (e: KeyboardEvent) => {
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      if (!options.isOpen()) options.open();
      focusFirst();
    } else if (e.key === 'Escape' && options.isOpen()) {
      e.stopPropagation();
      options.close();
    }
  });

  panel.addEventListener('keydown', (e: KeyboardEvent) => {
    const items = focusableItems(panel);
    const index = items.indexOf(document.activeElement as HTMLElement);
    const isField = (document.activeElement as HTMLElement | null)?.tagName === 'INPUT';
    switch (e.key) {
      case 'Escape':
        e.preventDefault();
        e.stopPropagation();
        options.close();
        trigger.focus();
        break;
      case 'ArrowDown':
        if (isField && (document.activeElement as HTMLInputElement).type === 'number') return;
        e.preventDefault();
        items[(index + 1) % items.length]?.focus();
        break;
      case 'ArrowUp':
        if (isField && (document.activeElement as HTMLInputElement).type === 'number') return;
        e.preventDefault();
        items[(index - 1 + items.length) % items.length]?.focus();
        break;
      case 'Home':
        if (isField) return;
        e.preventDefault();
        items[0]?.focus();
        break;
      case 'End':
        if (isField) return;
        e.preventDefault();
        items[items.length - 1]?.focus();
        break;
    }
  });

  // A click inside the panel (a toggle) must not reach the document listener
  // that closes all dropdowns.
  panel.addEventListener('click', (e: MouseEvent) => e.stopPropagation());

  // Focus leaving the panel and its trigger closes it (Tab past the end).
  panel.addEventListener('focusout', (e: FocusEvent) => {
    const next = e.relatedTarget as Node | null;
    if (next && !panel.contains(next) && next !== trigger && options.isOpen()) {
      options.close();
    }
  });
}

/**
 * For a dropdown that is closing: when focus was inside its panel it would be
 * left on a hidden element, so move it back to the trigger.
 */
export function returnFocusIfInside(panel: HTMLElement, trigger: HTMLElement): void {
  const active = document.activeElement;
  if (active && active !== trigger && panel.contains(active)) {
    trigger.focus();
  }
}
