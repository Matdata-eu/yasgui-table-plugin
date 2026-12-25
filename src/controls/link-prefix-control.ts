/**
 * Link Prefix Control Component
 * Lets users configure a URL prefix that wraps every URI link in the table,
 * e.g. to redirect clicks to a faceted browser instead of the raw URI.
 */

export interface LinkPrefixControlConfig {
  /** Current prefix value (empty string means no prefix). */
  prefix: string;
  /** Called whenever the user applies or clears the prefix. */
  onPrefixChange: (prefix: string) => void;
  /**
   * Style the toggle for the yasr plugin toolbar slot (`.yasr_toolbarButton`,
   * `aria-pressed` while a custom prefix is set).
   */
  hostToolbar?: boolean;
}

/**
 * Toolbar control that exposes an inline input for a user-configurable URI
 * link prefix.  When a prefix is set every URI in the table is opened as
 * `<prefix><uri>` instead of the raw URI.
 */
export class LinkPrefixControl {
  private container: HTMLElement;
  private toggleButton: HTMLButtonElement;
  private panelEl: HTMLElement;
  private inputEl: HTMLInputElement;
  private applyButton: HTMLButtonElement;
  private clearButton: HTMLButtonElement;
  private config: LinkPrefixControlConfig;
  private panelVisible: boolean = false;

  constructor(config: LinkPrefixControlConfig) {
    this.config = { ...config };
    this.container = this.createContainer();
    this.toggleButton = this.createToggleButton();
    this.inputEl = this.createInput();
    this.applyButton = this.createApplyButton();
    this.clearButton = this.createClearButton();
    this.panelEl = this.createPanel();
    this.toggleButton.setAttribute('aria-controls', this.panelEl.id);

    this.container.appendChild(this.toggleButton);
    this.container.appendChild(this.panelEl);

    this.updateToggleLabel();
  }

  // ---- DOM builders -------------------------------------------------------

  private createContainer(): HTMLElement {
    const el = document.createElement('div');
    el.className = 'table-link-prefix-control';
    return el;
  }

  private createToggleButton(): HTMLButtonElement {
    const btn = document.createElement('button');
    btn.className = this.config.hostToolbar ? 'yasr_toolbarButton' : 'table-toggle-button';
    // The visible text ("Link: default" / "Link: custom") is the name
    btn.setAttribute('aria-expanded', 'false');
    btn.addEventListener('click', () => this.togglePanel());
    return btn;
  }

  private createInput(): HTMLInputElement {
    const input = document.createElement('input');
    input.type = 'text';
    input.className = 'table-link-prefix-input';
    input.placeholder = 'https://example.org/browse?uri=';
    input.setAttribute('aria-label', 'URI link prefix URL');
    input.value = this.config.prefix;
    input.addEventListener('keydown', (e: KeyboardEvent) => {
      if (e.key === 'Enter') {
        this.applyPrefix();
      } else if (e.key === 'Escape') {
        e.stopPropagation();
        this.closePanel();
        this.toggleButton.focus();
      }
    });
    return input;
  }

  private createApplyButton(): HTMLButtonElement {
    const btn = document.createElement('button');
    btn.className = 'table-link-prefix-button table-link-prefix-button-apply';
    btn.textContent = 'Apply';
    btn.setAttribute('aria-label', 'Apply URI link prefix');
    btn.addEventListener('click', () => this.applyPrefix());
    return btn;
  }

  private createClearButton(): HTMLButtonElement {
    const btn = document.createElement('button');
    btn.className = 'table-link-prefix-button table-link-prefix-button-clear';
    btn.textContent = 'Clear';
    btn.setAttribute('aria-label', 'Clear URI link prefix');
    btn.addEventListener('click', () => this.clearPrefix());
    return btn;
  }

  private createPanel(): HTMLElement {
    const panel = document.createElement('div');
    panel.className = 'table-link-prefix-panel';
    panel.setAttribute('role', 'group');
    panel.setAttribute('aria-label', 'Link prefix');
    panel.id = `yasgui-table-link-prefix-${Math.random().toString(36).slice(2, 10)}`;
    panel.addEventListener('keydown', (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        this.closePanel();
        this.toggleButton.focus();
      }
    });
    panel.style.display = 'none';

    const label = document.createElement('span');
    label.className = 'table-link-prefix-panel-label';
    label.textContent = 'Link prefix';

    panel.appendChild(label);
    panel.appendChild(this.inputEl);
    panel.appendChild(this.applyButton);
    panel.appendChild(this.clearButton);
    return panel;
  }

  // ---- Actions ------------------------------------------------------------

  private togglePanel(): void {
    this.panelVisible = !this.panelVisible;
    this.panelEl.style.display = this.panelVisible ? 'flex' : 'none';
    this.toggleButton.setAttribute('aria-expanded', String(this.panelVisible));
    if (this.panelVisible) {
      // Sync input with current prefix value
      this.inputEl.value = this.config.prefix;
      this.inputEl.focus();
    }
  }

  private closePanel(): void {
    this.panelVisible = false;
    this.panelEl.style.display = 'none';
    this.toggleButton.setAttribute('aria-expanded', 'false');
  }

  private applyPrefix(): void {
    const newPrefix = this.inputEl.value.trim();
    this.config.prefix = newPrefix;
    this.config.onPrefixChange(newPrefix);
    this.updateToggleLabel();
    this.closePanel();
  }

  private clearPrefix(): void {
    this.inputEl.value = '';
    this.config.prefix = '';
    this.config.onPrefixChange('');
    this.updateToggleLabel();
    this.closePanel();
  }

  private updateToggleLabel(): void {
    this.toggleButton.textContent = this.config.prefix
      ? 'Link: custom'
      : 'Link: default';
    if (this.config.prefix) {
      this.toggleButton.classList.add('active');
    } else {
      this.toggleButton.classList.remove('active');
    }
    // Styled as active in the host toolbar by class: aria-pressed would make
    // it a toggle button, while it opens a panel (aria-expanded).
    this.toggleButton.classList.toggle('is-active', !!this.config.prefix);
    this.toggleButton.title = this.config.prefix
      ? `URI prefix: ${this.config.prefix}`
      : 'Set a custom URL prefix for URI links';
  }

  // ---- Public API ---------------------------------------------------------

  /**
   * Update the prefix value programmatically (without triggering onPrefixChange).
   */
  setPrefix(prefix: string): void {
    this.config.prefix = prefix;
    this.inputEl.value = prefix;
    this.updateToggleLabel();
  }

  /**
   * Get the DOM element for rendering.
   */
  getElement(): HTMLElement {
    return this.container;
  }

  /**
   * Clean up.
   */
  destroy(): void {
    this.container.remove();
  }
}
