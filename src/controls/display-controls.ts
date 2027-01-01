/**
 * Display Controls Component
 * Toggle buttons for URI display mode, datatype visibility, and ellipsis mode –
 * collapsed behind a "Display" dropdown trigger button.
 */

import { closeAllDropdowns, registerDropdown, returnFocusIfInside, wireDisclosure } from '../utils/dropdown-manager.js';
import { icon } from '../utils/icons.js';

export interface DisplayControlsConfig {
  uriDisplayMode: 'full' | 'abbreviated';
  showDatatypes: boolean;
  ellipsisMode: boolean;
  smartFormatters: boolean;
  decimalPlaces?: number;
  /** Show labels instead of IRIs */
  showLabels?: boolean;
  /** "Label from" as shown in its field: a prefixed name or IRI, '' = automatic */
  labelProperty?: string;
  onShowLabelsChange?: (show: boolean) => void;
  onLabelPropertyChange?: (value: string) => void;
  onUriDisplayChange: (mode: 'full' | 'abbreviated') => void;
  onShowDatatypesChange: (show: boolean) => void;
  onEllipsisModeChange: (enabled: boolean) => void;
  onSmartFormattersChange: (enabled: boolean) => void;
  onDecimalPlacesChange: (places: number | undefined) => void;
  /**
   * Render as the "View settings" button of the yasr plugin toolbar slot (`.yasr_toolbarButton`)
   * instead of the plugin's own toolbar.
   */
  hostToolbar?: boolean;
}

export class DisplayControls {
  private container: HTMLElement;
  private triggerButton: HTMLButtonElement;
  private panel: HTMLElement;
  private uriToggle: HTMLButtonElement;
  private labelsToggle: HTMLButtonElement;
  private labelPropertyRow: HTMLElement;
  private labelPropertyInput: HTMLInputElement;
  private datatypeToggle: HTMLButtonElement;
  private ellipsisToggle: HTMLButtonElement;
  private smartFormattersToggle: HTMLButtonElement;
  private decimalPlacesRow: HTMLElement;
  private decimalPlacesInput: HTMLInputElement;
  private config: DisplayControlsConfig;
  private isOpen = false;

  constructor(config: DisplayControlsConfig) {
    this.config = config;
    this.container = this.createContainer();
    this.uriToggle = this.createUriToggle();
    this.labelsToggle = this.createLabelsToggle();
    this.labelPropertyInput = this.createLabelPropertyInput();
    this.labelPropertyRow = this.createLabelPropertyRow();
    this.datatypeToggle = this.createDatatypeToggle();
    this.ellipsisToggle = this.createEllipsisToggle();
    this.smartFormattersToggle = this.createSmartFormattersToggle();
    this.decimalPlacesInput = this.createDecimalPlacesInput();
    this.decimalPlacesRow = this.createDecimalPlacesRow();

    this.panel = this.createPanel();
    this.triggerButton = this.createTriggerButton();

    this.container.appendChild(this.triggerButton);
    this.container.appendChild(this.panel);

    wireDisclosure(this.triggerButton, this.panel, {
      label: this.config.hostToolbar ? 'View settings' : 'Display options',
      isOpen: () => this.isOpen,
      open: () => this.open(),
      close: () => this.close(),
    });
    registerDropdown(this);
  }

  private createContainer(): HTMLElement {
    const container = document.createElement('div');
    container.className = 'table-display-controls table-dropdown-group';
    return container;
  }

  private createTriggerButton(): HTMLButtonElement {
    const button = document.createElement('button');
    button.className = this.config.hostToolbar
      ? 'yasr_toolbarButton table-dropdown-trigger'
      : 'table-toggle-button table-dropdown-trigger';
    button.setAttribute('aria-expanded', 'false');
    button.setAttribute('title', this.config.hostToolbar ? 'View settings' : 'Display options');
    button.innerHTML = this.config.hostToolbar
      ? `${icon('sliders-horizontal')}<span>View settings</span>`
      : `<span>Display</span>${icon('chevron-down', 12, 'table-dropdown-caret')}`;
    button.addEventListener('click', (e) => {
      e.stopPropagation();
      this.toggle();
    });
    return button;
  }

  private createPanel(): HTMLElement {
    const panel = document.createElement('div');
    // View settings sit at the far right of the host toolbar: open towards the left
    panel.className = this.config.hostToolbar
      ? 'table-dropdown-panel table-dropdown-panel-end'
      : 'table-dropdown-panel';
    panel.appendChild(this.uriToggle);
    panel.appendChild(this.labelsToggle);
    panel.appendChild(this.labelPropertyRow);
    panel.appendChild(this.datatypeToggle);
    panel.appendChild(this.ellipsisToggle);
    panel.appendChild(this.smartFormattersToggle);
    panel.appendChild(this.decimalPlacesRow);
    return panel;
  }

  private createDecimalPlacesInput(): HTMLInputElement {
    const input = document.createElement('input');
    input.type = 'number';
    input.className = 'table-decimal-places-input';
    input.min = '0';
    input.max = '15';
    input.step = '1';
    input.placeholder = 'Raw';
    input.setAttribute('aria-label', 'Number of fraction digits for decimal values');
    input.value = this.config.decimalPlaces !== undefined ? String(this.config.decimalPlaces) : '';
    input.addEventListener('change', () => this.applyDecimalPlaces());
    input.addEventListener('keydown', (e: KeyboardEvent) => {
      if (e.key === 'Enter') {
        this.applyDecimalPlaces();
      }
      e.stopPropagation();
    });
    return input;
  }

  private createDecimalPlacesRow(): HTMLElement {
    const row = document.createElement('div');
    row.className = 'table-dropdown-item table-decimal-places-control';
    row.setAttribute('title', 'Fixed number of fraction digits for xsd:float, xsd:double and xsd:decimal values (empty = raw)');
    // Keep the dropdown open while interacting with the input
    row.addEventListener('click', (e) => e.stopPropagation());

    const label = document.createElement('span');
    label.className = 'table-decimal-places-label';
    label.textContent = 'Decimals';

    row.appendChild(label);
    row.appendChild(this.decimalPlacesInput);
    return row;
  }

  private applyDecimalPlaces(): void {
    const raw = this.decimalPlacesInput.value.trim();
    let places: number | undefined;
    if (raw !== '') {
      const parsed = Number(raw);
      if (Number.isFinite(parsed)) {
        places = Math.min(15, Math.max(0, Math.round(parsed)));
      }
    }
    this.config.decimalPlaces = places;
    // Reflect clamped/cleared value back in the input
    this.decimalPlacesInput.value = places !== undefined ? String(places) : '';
    this.config.onDecimalPlacesChange(places);
  }

  private createUriToggle(): HTMLButtonElement {
    const button = document.createElement('button');
    button.className = 'table-toggle-button table-dropdown-item';
    button.setAttribute('title', 'Toggle between full and abbreviated URIs');
    this.updateUriToggleText(button, this.config.uriDisplayMode);
    button.addEventListener('click', () => {
      const newMode = this.config.uriDisplayMode === 'full' ? 'abbreviated' : 'full';
      this.config.uriDisplayMode = newMode;
      this.updateUriToggleText(button, newMode);
      this.config.onUriDisplayChange(newMode);
    });
    return button;
  }

  private createLabelsToggle(): HTMLButtonElement {
    const button = document.createElement('button');
    button.className = 'table-toggle-button table-dropdown-item';
    button.setAttribute(
      'title',
      'Show the label of a resource (rdfs:label, skos:prefLabel, ...) instead of its IRI. Labels are fetched from the endpoint in the background.'
    );
    this.updateLabelsToggleText(button, !!this.config.showLabels);
    button.addEventListener('click', () => {
      const show = !this.config.showLabels;
      this.config.showLabels = show;
      this.updateLabelsToggleText(button, show);
      this.labelPropertyInput.disabled = !show;
      this.config.onShowLabelsChange?.(show);
    });
    return button;
  }

  private createLabelPropertyInput(): HTMLInputElement {
    const input = document.createElement('input');
    input.type = 'text';
    input.className = 'table-label-property-input';
    input.placeholder = 'Automatic';
    input.spellcheck = false;
    input.setAttribute('aria-label', 'Label from: predicate whose value is the label (empty for automatic)');
    input.value = this.config.labelProperty || '';
    input.disabled = !this.config.showLabels;
    input.addEventListener('change', () => this.applyLabelProperty());
    input.addEventListener('keydown', (e: KeyboardEvent) => {
      if (e.key === 'Enter') {
        this.applyLabelProperty();
      }
      e.stopPropagation();
    });
    return input;
  }

  private createLabelPropertyRow(): HTMLElement {
    const row = document.createElement('div');
    row.className = 'table-dropdown-item table-label-property-control';
    row.setAttribute(
      'title',
      'Predicate whose value is the label, e.g. skos:notation. Empty: the first of rdfs:label, skos:prefLabel, dcterms:title, dc:title, schema:name, foaf:name, skos:notation.'
    );
    row.addEventListener('click', (e) => e.stopPropagation());

    const label = document.createElement('span');
    label.className = 'table-label-property-label';
    label.textContent = 'Label from';

    row.appendChild(label);
    row.appendChild(this.labelPropertyInput);
    return row;
  }

  private applyLabelProperty(): void {
    const value = this.labelPropertyInput.value.trim();
    if (value === (this.config.labelProperty || '')) return;
    this.config.labelProperty = value;
    this.config.onLabelPropertyChange?.(value);
  }

  private createDatatypeToggle(): HTMLButtonElement {
    const button = document.createElement('button');
    button.className = 'table-toggle-button table-dropdown-item';
    button.setAttribute('title', 'Show or hide datatype annotations');
    this.updateDatatypeToggleText(button, this.config.showDatatypes);
    button.addEventListener('click', () => {
      const newShow = !this.config.showDatatypes;
      this.config.showDatatypes = newShow;
      this.updateDatatypeToggleText(button, newShow);
      this.config.onShowDatatypesChange(newShow);
    });
    return button;
  }

  private createEllipsisToggle(): HTMLButtonElement {
    const button = document.createElement('button');
    button.className = 'table-toggle-button table-dropdown-item';
    button.setAttribute('title', 'Truncate long content with ellipsis');
    this.updateEllipsisToggleText(button, this.config.ellipsisMode);
    button.addEventListener('click', () => {
      const newEnabled = !this.config.ellipsisMode;
      this.config.ellipsisMode = newEnabled;
      this.updateEllipsisToggleText(button, newEnabled);
      this.config.onEllipsisModeChange(newEnabled);
    });
    return button;
  }

  private createSmartFormattersToggle(): HTMLButtonElement {
    const button = document.createElement('button');
    button.className = 'table-toggle-button table-dropdown-item';
    button.setAttribute('title', 'Apply formatters by XSD datatype and variable name convention');
    this.updateSmartFormattersToggleText(button, this.config.smartFormatters);
    button.addEventListener('click', () => {
      const newEnabled = !this.config.smartFormatters;
      this.config.smartFormatters = newEnabled;
      this.updateSmartFormattersToggleText(button, newEnabled);
      this.config.onSmartFormattersChange(newEnabled);
    });
    return button;
  }

  private updateUriToggleText(button: HTMLButtonElement, mode: 'full' | 'abbreviated'): void {
    button.textContent = mode === 'full' ? 'URI: full' : 'URI: short';
    button.classList.toggle('active', mode === 'abbreviated');
  }

  private updateLabelsToggleText(button: HTMLButtonElement, show: boolean): void {
    button.textContent = show ? 'Labels: on' : 'Labels: off';
    button.classList.toggle('active', show);
  }

  private updateDatatypeToggleText(button: HTMLButtonElement, show: boolean): void {
    button.textContent = show ? 'Types: on' : 'Types: off';
    button.classList.toggle('active', show);
  }

  private updateEllipsisToggleText(button: HTMLButtonElement, enabled: boolean): void {
    button.textContent = enabled ? 'Ellipsis: on' : 'Ellipsis: off';
    button.classList.toggle('active', enabled);
  }

  private updateSmartFormattersToggleText(button: HTMLButtonElement, enabled: boolean): void {
    button.textContent = enabled ? 'Smart formatters: on' : 'Smart formatters: off';
    if (enabled) {
      button.classList.add('active');
    } else {
      button.classList.remove('active');
    }
  }

  toggle(): void {
    this.isOpen ? this.close() : this.open();
  }

  open(): void {
    closeAllDropdowns();
    this.isOpen = true;
    this.panel.classList.add('open');
    this.triggerButton.setAttribute('aria-expanded', 'true');
  }

  /** Whether the panel is open. */
  isOpenNow(): boolean {
    return this.isOpen;
  }

  /**
   * Index of the panel item that has focus, or -1. Used to put focus back
   * after the table redraws the toolbar.
   */
  getFocusedItemIndex(): number {
    const items = Array.from(this.panel.querySelectorAll<HTMLElement>('button, input'));
    return items.indexOf(document.activeElement as HTMLElement);
  }

  /** Open the panel again after a redraw, with focus on the given item. */
  restoreOpen(focusIndex: number): void {
    this.open();
    if (focusIndex >= 0) {
      const items = Array.from(this.panel.querySelectorAll<HTMLElement>('button, input'));
      items[focusIndex]?.focus();
    }
  }

  close(): void {
    if (this.isOpen) returnFocusIfInside(this.panel, this.triggerButton);
    this.isOpen = false;
    this.panel.classList.remove('open');
    this.triggerButton.setAttribute('aria-expanded', 'false');
  }

  setUriDisplayMode(mode: 'full' | 'abbreviated'): void {
    this.config.uriDisplayMode = mode;
    this.updateUriToggleText(this.uriToggle, mode);
  }

  setShowLabels(show: boolean): void {
    this.config.showLabels = show;
    this.updateLabelsToggleText(this.labelsToggle, show);
    this.labelPropertyInput.disabled = !show;
  }

  setLabelProperty(value: string): void {
    this.config.labelProperty = value;
    this.labelPropertyInput.value = value;
  }

  setShowDatatypes(show: boolean): void {
    this.config.showDatatypes = show;
    this.updateDatatypeToggleText(this.datatypeToggle, show);
  }

  setEllipsisMode(enabled: boolean): void {
    this.config.ellipsisMode = enabled;
    this.updateEllipsisToggleText(this.ellipsisToggle, enabled);
  }

  /**
   * Update the smart formatters setting programmatically
   */
  setSmartFormatters(enabled: boolean): void {
    this.config.smartFormatters = enabled;
    this.updateSmartFormattersToggleText(this.smartFormattersToggle, enabled);
  }

  /**
   * Update the decimal places setting programmatically (undefined = raw)
   */
  setDecimalPlaces(places: number | undefined): void {
    this.config.decimalPlaces = places;
    this.decimalPlacesInput.value = places !== undefined ? String(places) : '';
  }

  /**
   * Get the DOM element for rendering
   */
  getElement(): HTMLElement {
    return this.container;
  }

  destroy(): void {
    this.container.remove();
  }
}
