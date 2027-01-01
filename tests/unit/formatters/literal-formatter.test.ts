/**
 * Tests for Literal Formatter
 */

import { LiteralFormatter } from '../../../src/formatters/literal-formatter';

// Mock CellComponent
const createMockCell = (binding: any) => ({
  getValue: () => binding,
}) as any;

describe('LiteralFormatter', () => {
  describe('format with showDatatypes enabled', () => {
    it('should display datatype for typed literals', () => {
      const formatter = new LiteralFormatter(true);
      const cell = createMockCell({
        type: 'literal',
        value: '42',
        datatype: 'http://www.w3.org/2001/XMLSchema#integer',
      });
      
      const result = formatter.format(cell) as HTMLElement;
      
      expect(result.textContent).toContain('42');
      expect(result.textContent).toContain('xsd:integer');
    });

    it('should abbreviate XSD datatypes', () => {
      const formatter = new LiteralFormatter(true);
      
      const intCell = createMockCell({
        type: 'literal',
        value: '42',
        datatype: 'http://www.w3.org/2001/XMLSchema#integer',
      });
      expect((formatter.format(intCell) as HTMLElement).textContent).toContain('xsd:integer');
      
      // xsd:boolean is rendered as tick/cross, not with datatype annotation
      const boolCell = createMockCell({
        type: 'literal',
        value: 'true',
        datatype: 'http://www.w3.org/2001/XMLSchema#boolean',
      });
      expect((formatter.format(boolCell) as HTMLElement).querySelector('svg.table-icon-check')).not.toBeNull();
    });
  });

  describe('format with language tags', () => {
    it('should display language tag', () => {
      const formatter = new LiteralFormatter(false);
      const cell = createMockCell({
        type: 'literal',
        value: 'Hello',
        'xml:lang': 'en',
      });
      
      const result = formatter.format(cell) as HTMLElement;
      
      expect(result.textContent).toContain('Hello');
      expect(result.textContent).toContain('@en');
    });
  });

  describe('format with showDatatypes disabled', () => {
    it('should not display datatype', () => {
      const formatter = new LiteralFormatter(false);
      const cell = createMockCell({
        type: 'literal',
        value: '42',
        datatype: 'http://www.w3.org/2001/XMLSchema#integer',
      });
      
      const result = formatter.format(cell) as HTMLElement;
      
      expect(result.textContent).toBe('42');
      expect(result.textContent).not.toContain('xsd:');
    });

    it('should display plain literals without annotations', () => {
      const formatter = new LiteralFormatter(false);
      const cell = createMockCell({
        type: 'literal',
        value: 'plain text',
      });
      
      const result = formatter.format(cell) as HTMLElement;
      
      expect(result.textContent).toBe('plain text');
    });
  });

  describe('edge cases', () => {
    it('should handle empty string', () => {
      const formatter = new LiteralFormatter(false);
      const cell = createMockCell({
        type: 'literal',
        value: '',
      });
      
      const result = formatter.format(cell) as HTMLElement;
      
      expect(result.textContent).toBe('');
    });

    it('should handle non-literal bindings', () => {
      const formatter = new LiteralFormatter(false);
      const cell = createMockCell({ type: 'uri', value: 'http://example.org' });
      
      const result = formatter.format(cell);
      
      expect(result).toBe('');
    });

    it('should handle undefined binding', () => {
      const formatter = new LiteralFormatter(false);
      const cell = createMockCell(undefined);
      
      const result = formatter.format(cell);
      
      expect(result).toBe('');
    });

    it('should handle special characters', () => {
      const formatter = new LiteralFormatter(false);
      const cell = createMockCell({
        type: 'literal',
        value: '<>&"\'',
      });
      
      const result = formatter.format(cell) as HTMLElement;
      
      expect(result.textContent).toBe('<>&"\'');
    });
  });

  describe('xsd:boolean formatting', () => {
    it('should render "true" as a tick', () => {
      const formatter = new LiteralFormatter(false);
      const cell = createMockCell({
        type: 'literal',
        value: 'true',
        datatype: 'http://www.w3.org/2001/XMLSchema#boolean',
      });
      const result = formatter.format(cell) as HTMLElement;
      expect(result.querySelector('svg.table-icon-check')).not.toBeNull();
      expect(result.getAttribute('aria-label')).toBe('true');
      expect(result.classList.contains('table-tick')).toBe(true);
      expect(result.classList.contains('table-tick-cross')).toBe(true);
    });

    it('should render "false" as a cross', () => {
      const formatter = new LiteralFormatter(false);
      const cell = createMockCell({
        type: 'literal',
        value: 'false',
        datatype: 'http://www.w3.org/2001/XMLSchema#boolean',
      });
      const result = formatter.format(cell) as HTMLElement;
      expect(result.querySelector('svg.table-icon-x')).not.toBeNull();
      expect(result.getAttribute('aria-label')).toBe('false');
      expect(result.classList.contains('table-cross')).toBe(true);
    });

    it('should render "1" as a tick', () => {
      const formatter = new LiteralFormatter(true);
      const cell = createMockCell({
        type: 'literal',
        value: '1',
        datatype: 'http://www.w3.org/2001/XMLSchema#boolean',
      });
      const result = formatter.format(cell) as HTMLElement;
      expect(result.querySelector('svg.table-icon-check')).not.toBeNull();
      expect(result.getAttribute('aria-label')).toBe('true');
    });

    it('should include the raw value as a tooltip', () => {
      const formatter = new LiteralFormatter(false);
      const cell = createMockCell({
        type: 'literal',
        value: 'true',
        datatype: 'http://www.w3.org/2001/XMLSchema#boolean',
      });
      const result = formatter.format(cell) as HTMLElement;
      expect(result.title).toBe('true');
    });
  });

  describe('setShowDatatypes', () => {
    it('should update datatype visibility', () => {
      const formatter = new LiteralFormatter(false);
      
      formatter.setShowDatatypes(true);
      
      const cell = createMockCell({
        type: 'literal',
        value: '42',
        datatype: 'http://www.w3.org/2001/XMLSchema#integer',
      });
      
      const result = formatter.format(cell) as HTMLElement;
      expect(result.textContent).toContain('xsd:integer');
    });
  });

  describe('decimalPlaces fraction-digit formatting', () => {
    const XSD = 'http://www.w3.org/2001/XMLSchema#';

    it('should round xsd:double to the configured number of digits', () => {
      const formatter = new LiteralFormatter(false, 2);
      const cell = createMockCell({
        type: 'literal',
        value: '3.14159265',
        datatype: `${XSD}double`,
      });

      const result = formatter.format(cell) as HTMLElement;
      expect(result.querySelector('.table-literal-value')!.textContent).toBe('3.14');
    });

    it('should pad xsd:decimal with trailing zeros', () => {
      const formatter = new LiteralFormatter(false, 3);
      const cell = createMockCell({
        type: 'literal',
        value: '5',
        datatype: `${XSD}decimal`,
      });

      const result = formatter.format(cell) as HTMLElement;
      expect(result.querySelector('.table-literal-value')!.textContent).toBe('5.000');
    });

    it('should round xsd:float to zero fraction digits', () => {
      const formatter = new LiteralFormatter(false, 0);
      const cell = createMockCell({
        type: 'literal',
        value: '2.718',
        datatype: `${XSD}float`,
      });

      const result = formatter.format(cell) as HTMLElement;
      expect(result.querySelector('.table-literal-value')!.textContent).toBe('3');
    });

    it.each([
      // value, fraction digits, shown
      ['0.000123456', 2, '0.000123'],
      ['-0.000123456', 2, '-0.000123'],
      ['0.004', 2, '0.004'],
      ['0.005', 2, '0.005'],
      ['0.05', 2, '0.05'],
      ['0.0567', 2, '0.0567'],
      ['1.5E-12', 2, '1.5e-12'],
      ['0.4', 0, '0.4'],
      ['0.00123456', 4, '0.00123'],
      // Enough digits are left: rounded as before
      ['0.123456', 2, '0.12'],
      ['0.0123456', 4, '0.0123'],
      ['0.5', 2, '0.50'],
      ['0', 2, '0.00'],
      ['1.5E-9', 10, '0.0000000015'],
      ['15.243611539', 2, '15.24'],
      // Rounded on the digits as written, not through a JavaScript number (#72)
      ['12345678901234567.89', 2, '12345678901234567.89'],
      ['1.005', 2, '1.01'],
      ['-1.005', 2, '-1.01'],
      ['2599093.318', 15, '2599093.318000000000000'],
      ['9.999', 2, '10.00'],
      ['1.5E3', 2, '1500.00'],
    ])('should not round %s away with %i fraction digits', (value, places, shown) => {
      const formatter = new LiteralFormatter(false, places);
      const cell = createMockCell({ type: 'literal', value, datatype: `${XSD}decimal` });

      const result = formatter.format(cell) as HTMLElement;
      expect(result.querySelector('.table-literal-value')!.textContent).toBe(shown);
    });

    it('should leave other datatypes (e.g. xsd:integer) untouched', () => {
      const formatter = new LiteralFormatter(false, 2);
      const cell = createMockCell({
        type: 'literal',
        value: '42',
        datatype: `${XSD}integer`,
      });

      const result = formatter.format(cell) as HTMLElement;
      expect(result.querySelector('.table-literal-value')!.textContent).toBe('42');
    });

    it('should leave plain (untyped) literals untouched', () => {
      const formatter = new LiteralFormatter(false, 2);
      const cell = createMockCell({
        type: 'literal',
        value: '1.23456',
      });

      const result = formatter.format(cell) as HTMLElement;
      expect(result.querySelector('.table-literal-value')!.textContent).toBe('1.23456');
    });

    it('should leave non-numeric typed values untouched', () => {
      const formatter = new LiteralFormatter(false, 2);
      const cell = createMockCell({
        type: 'literal',
        value: 'NaN-value',
        datatype: `${XSD}double`,
      });

      const result = formatter.format(cell) as HTMLElement;
      expect(result.querySelector('.table-literal-value')!.textContent).toBe('NaN-value');
    });

    it('should show raw values when decimalPlaces is undefined', () => {
      const formatter = new LiteralFormatter(false);
      const cell = createMockCell({
        type: 'literal',
        value: '0.123456789',
        datatype: `${XSD}decimal`,
      });

      const result = formatter.format(cell) as HTMLElement;
      expect(result.querySelector('.table-literal-value')!.textContent).toBe('0.123456789');
    });

    it('should be updatable via setDecimalPlaces', () => {
      const formatter = new LiteralFormatter(false, 2);
      const cell = createMockCell({
        type: 'literal',
        value: '1.23456',
        datatype: `${XSD}double`,
      });

      formatter.setDecimalPlaces(4);
      expect(
        (formatter.format(cell) as HTMLElement).querySelector('.table-literal-value')!.textContent
      ).toBe('1.2346');

      formatter.setDecimalPlaces(undefined);
      expect(
        (formatter.format(cell) as HTMLElement).querySelector('.table-literal-value')!.textContent
      ).toBe('1.23456');
    });

    it('should still show the datatype annotation alongside the rounded value', () => {
      const formatter = new LiteralFormatter(true, 1);
      const cell = createMockCell({
        type: 'literal',
        value: '9.876',
        datatype: `${XSD}decimal`,
      });

      const result = formatter.format(cell) as HTMLElement;
      expect(result.textContent).toContain('9.9');
      expect(result.textContent).toContain('xsd:decimal');
    });
  });
  describe('large doubles and floats', () => {
    const XSD = 'http://www.w3.org/2001/XMLSchema#';
    const shown = (places: number | undefined, value: string, type = 'double') =>
      new LiteralFormatter(false, places).formatNumber({ type: 'literal', value, datatype: `${XSD}${type}` });

    it('should show a double of 1e21 or more in exponent form', () => {
      expect(shown(2, '6.02214076e23')).toBe('6.02e23');
      expect(shown(2, '-1.5e300')).toBe('-1.50e300');
      expect(shown(2, '3.4028235e38', 'float')).toBe('3.40e38');
      expect(shown(0, '6.02214076e23')).toBe('6e23');
      expect(shown(2, '1000000000000000000000')).toBe('1.00e21');
    });

    it('should carry a rounded mantissa of 10 into the exponent', () => {
      expect(shown(2, '9.999e23')).toBe('1.00e24');
      expect(shown(1, '-9.96e22')).toBe('-1.0e23');
    });

    it('should keep the fixed form below 1e21', () => {
      expect(shown(2, '123456.789e3')).toBe('123456789.00');
      expect(shown(2, '999999999999999999999')).toBe('999999999999999999999.00');
      expect(shown(2, '1.5e-10')).toBe('1.5e-10');
    });

    it('should leave a value outside the range of its datatype as written', () => {
      expect(shown(2, '1e400')).toBe('1e400');
      expect(shown(2, '1e39', 'float')).toBe('1e39');
    });

    it('should not use exponent form for a large xsd:decimal', () => {
      expect(shown(2, '602214076000000000000000', 'decimal')).toBe('602214076000000000000000.00');
    });

    it('should show raw values when decimalPlaces is undefined', () => {
      expect(shown(undefined, '6.02214076e23')).toBe('6.02214076e23');
    });
  });
});
