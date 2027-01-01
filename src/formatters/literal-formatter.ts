/**
 * Literal Formatter
 * Formats literal bindings with optional datatype annotations
 */

import { SparqlBinding } from '../types/sparql';
import { CellComponent } from '../types/tabulator';
import { icon } from '../utils/icons';
import { DecimalParts, parseDecimal, toFixedDecimal } from '../utils/decimal';

/** XSD datatypes that support fraction-digit formatting */
const DECIMAL_DATATYPES = new Set([
  'http://www.w3.org/2001/XMLSchema#float',
  'http://www.w3.org/2001/XMLSchema#double',
  'http://www.w3.org/2001/XMLSchema#decimal',
]);

/** Significant digits of a small number that the fraction digits would round away */
const SIGNIFICANT_DIGITS = 3;

const XSD_FLOAT = 'http://www.w3.org/2001/XMLSchema#float';
const XSD_DOUBLE = 'http://www.w3.org/2001/XMLSchema#double';

/** Largest finite xsd:float */
const FLOAT_MAX = 3.4028235e38;

/**
 * Integer digits from which a double or float is shown in exponent form,
 * as JavaScript's Number#toString does from 1e21 on.
 */
const EXPONENT_FROM_DIGITS = 22;

export class LiteralFormatter {
  private showDatatypes: boolean;
  private decimalPlaces?: number;

  constructor(showDatatypes = false, decimalPlaces?: number) {
    this.showDatatypes = showDatatypes;
    this.decimalPlaces = decimalPlaces;
  }

  /**
   * Format xsd:boolean literal as a tick or cross icon
   */
  formatBoolean(value: string): HTMLElement {
    const isTrue = value === 'true' || value === '1';
    const span = document.createElement('span');
    span.className = isTrue ? 'table-tick-cross table-tick' : 'table-tick-cross table-cross';
    span.innerHTML = icon(isTrue ? 'check' : 'x');
    span.title = value;
    span.setAttribute('role', 'img');
    span.setAttribute('aria-label', isTrue ? 'true' : 'false');
    return span;
  }

  /**
   * Format literal binding for display
   */
  format(cell: CellComponent): string | HTMLElement {
    const binding = cell.getValue() as SparqlBinding | undefined;

    if (!binding || binding.type !== 'literal') {
      return '';
    }

    // XSD boolean → tick/cross (always active as a default formatter by datatype)
    if (binding.datatype === 'http://www.w3.org/2001/XMLSchema#boolean') {
      return this.formatBoolean(binding.value);
    }

    const container = document.createElement('span');
    container.className = 'table-literal';

    // Main value (rounded when a fixed number of fraction digits is configured)
    const valueSpan = document.createElement('span');
    valueSpan.className = 'table-literal-value';
    valueSpan.textContent = this.formatValue(binding);
    container.appendChild(valueSpan);

    // Language tag
    if (binding['xml:lang']) {
      const langSpan = document.createElement('span');
      langSpan.className = 'table-literal-lang';
      langSpan.textContent = `@${binding['xml:lang']}`;
      langSpan.title = `Language: ${binding['xml:lang']}`;
      container.appendChild(langSpan);
    }

    // Datatype annotation
    if (this.showDatatypes && binding.datatype) {
      const datatypeSpan = document.createElement('span');
      datatypeSpan.className = 'table-literal-datatype';
      const shortType = this.abbreviateDatatype(binding.datatype);
      datatypeSpan.textContent = `^^${shortType}`;
      datatypeSpan.title = `Datatype: ${binding.datatype}`;
      container.appendChild(datatypeSpan);
    }

    return container;
  }

  /**
   * A literal's value as the table shows it: decimals rounded to the
   * configured number of places, other values unchanged.
   */
  formatNumber(binding: SparqlBinding): string {
    return this.formatValue(binding);
  }

  /**
   * Format the raw literal value, applying fraction-digit rounding for
   * xsd:float, xsd:double and xsd:decimal when decimalPlaces is configured.
   * A small number that this would round away, to zero or to a single digit,
   * is shown with three significant digits instead. A double or float of
   * 1e21 or more is shown in exponent form (6.02e23), with the configured
   * number of decimals in its mantissa.
   * Non-numeric values, and values outside the range of their datatype,
   * are returned unchanged.
   */
  private formatValue(binding: SparqlBinding): string {
    if (
      this.decimalPlaces === undefined ||
      !binding.datatype ||
      !DECIMAL_DATATYPES.has(binding.datatype)
    ) {
      return binding.value;
    }

    // Round the digits as written: going through a JavaScript number would
    // change values with more than ~16 digits, and 1.005 would become 1.00.
    const parts = parseDecimal(binding.value);
    if (!parts) {
      return binding.value;
    }

    const isFloating = binding.datatype === XSD_FLOAT || binding.datatype === XSD_DOUBLE;
    if (isFloating) {
      const max = binding.datatype === XSD_FLOAT ? FLOAT_MAX : Number.MAX_VALUE;
      const magnitude = Math.abs(Number(binding.value));
      // 1e400 is no double: leave the value as written.
      if (!Number.isFinite(magnitude) || magnitude > max) return binding.value;
      if (parts.int.length >= EXPONENT_FROM_DIGITS) {
        return toExponentForm(parts, this.decimalPlaces);
      }
    }

    const { text: fixed, exact } = toFixedDecimal(parts, this.decimalPlaces);
    if (exact) return fixed;
    // Digits left after rounding, leading zeros aside: none in "0.00", one in "0.01".
    const digits = fixed.replace(/[^0-9]/g, '').replace(/^0+/, '').length;
    const wanted = Math.min(SIGNIFICANT_DIGITS, Math.max(1, this.decimalPlaces));
    if (digits >= wanted) return fixed;
    const num = Number(binding.value);
    return Number.isFinite(num) ? String(Number(num.toPrecision(SIGNIFICANT_DIGITS))) : fixed;
  }

  /**
   * Abbreviate XSD datatype URIs
   */
  private abbreviateDatatype(datatype: string): string {
    const xsdPrefix = 'http://www.w3.org/2001/XMLSchema#';
    if (datatype.startsWith(xsdPrefix)) {
      return `xsd:${datatype.substring(xsdPrefix.length)}`;
    }

    // Fallback: extract local name
    const lastHash = datatype.lastIndexOf('#');
    const lastSlash = datatype.lastIndexOf('/');
    const splitIndex = Math.max(lastHash, lastSlash);

    if (splitIndex > 0) {
      return datatype.substring(splitIndex + 1);
    }

    return datatype;
  }

  /**
   * Update datatype display setting
   */
  setShowDatatypes(show: boolean): void {
    this.showDatatypes = show;
  }

  /**
   * Update the fixed number of fraction digits (undefined = raw value)
   */
  setDecimalPlaces(places?: number): void {
    this.decimalPlaces = places;
  }
}

/**
 * A number in exponent form with `places` decimals in its mantissa, rounded
 * on the digits as written: 6.02214076e23 with 2 places is "6.02e23".
 * Only for values whose integer part is not zero.
 */
function toExponentForm(parts: DecimalParts, places: number): string {
  let exponent = parts.int.length - 1;
  const mantissa: DecimalParts = {
    negative: parts.negative,
    int: parts.int[0],
    frac: parts.int.slice(1) + parts.frac,
  };
  let { text } = toFixedDecimal(mantissa, places);
  // 9.999e23 rounds to "10.00": move the point one more place.
  const digitsOnly = text.replace(/^-/, '');
  if (digitsOnly.startsWith('10')) {
    exponent += 1;
    text = toFixedDecimal({ negative: parts.negative, int: '1', frac: '' }, places).text;
  }
  return `${text}e${exponent}`;
}
