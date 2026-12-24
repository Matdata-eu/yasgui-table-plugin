/**
 * Tests for sorting bindings by datatype (#69)
 */

import { compareBindings } from '../../../src/utils/sort';
import { SparqlBinding } from '../../../src/types/sparql';

const XSD = 'http://www.w3.org/2001/XMLSchema#';

function lit(value: string, datatype?: string): SparqlBinding {
  return datatype ? { type: 'literal', value, datatype: XSD + datatype } : { type: 'literal', value };
}

function sorted(values: Array<SparqlBinding | undefined>): Array<string | undefined> {
  // Sort wrappers: Array#sort moves undefined entries to the end itself
  // without calling the comparator, Tabulator does not.
  return values
    .map((binding) => ({ binding }))
    .sort((x, y) => compareBindings(x.binding, y.binding))
    .map((x) => x.binding?.value);
}

describe('compareBindings', () => {
  it('sorts xsd:date chronologically, not by year only', () => {
    expect(sorted([lit('1854-02-10', 'date'), lit('1854-02-04', 'date'), lit('1854-02-17', 'date')])).toEqual([
      '1854-02-04',
      '1854-02-10',
      '1854-02-17',
    ]);
    expect(
      sorted([lit('2018-06-13', 'date'), lit('2017-02-24', 'date'), lit('2018-10-02', 'date'), lit('2017-01-21', 'date')])
    ).toEqual(['2017-01-21', '2017-02-24', '2018-06-13', '2018-10-02']);
  });

  it('reads dates with a time zone', () => {
    expect(sorted([lit('2024-01-15+02:00', 'date'), lit('2024-01-02Z', 'date')])).toEqual([
      '2024-01-02Z',
      '2024-01-15+02:00',
    ]);
  });

  it('sorts dateTimes within the same year', () => {
    expect(
      sorted([
        lit('2026-11-03T10:00:00Z', 'dateTime'),
        lit('2026-02-01T08:30:00Z', 'dateTime'),
        lit('2026-02-01T08:00:00Z', 'dateTime'),
      ])
    ).toEqual(['2026-02-01T08:00:00Z', '2026-02-01T08:30:00Z', '2026-11-03T10:00:00Z']);
  });

  it('sorts xsd:time and gYear', () => {
    expect(sorted([lit('13:05:00', 'time'), lit('09:30:00', 'time')])).toEqual(['09:30:00', '13:05:00']);
    expect(sorted([lit('1999', 'gYear'), lit('0850', 'gYear'), lit('2001', 'gYear')])).toEqual(['0850', '1999', '2001']);
  });

  it('sorts numbers numerically', () => {
    expect(sorted([lit('10', 'integer'), lit('9', 'integer'), lit('-3.5', 'decimal'), lit('1e3', 'double')])).toEqual([
      '-3.5',
      '9',
      '10',
      '1e3',
    ]);
  });

  it('treats plain number literals without a datatype as numbers', () => {
    expect(sorted([lit('10'), lit('9.5'), lit('-1')])).toEqual(['-1', '9.5', '10']);
  });

  it('sorts text that starts with digits as natural text, not by the leading number', () => {
    expect(sorted([lit('10 Main Street'), lit('10 Avenue Road'), lit('9 Main Street')])).toEqual([
      '9 Main Street',
      '10 Avenue Road',
      '10 Main Street',
    ]);
    expect(sorted([lit('station10'), lit('station2'), lit('station1')])).toEqual(['station1', 'station2', 'station10']);
  });

  it('sorts IRIs as text', () => {
    const a: SparqlBinding = { type: 'uri', value: 'http://ex.org/b' };
    const b: SparqlBinding = { type: 'uri', value: 'http://ex.org/a' };
    expect(sorted([a, b])).toEqual(['http://ex.org/a', 'http://ex.org/b']);
  });

  it('sorts booleans false before true', () => {
    expect(sorted([lit('true', 'boolean'), lit('false', 'boolean')])).toEqual(['false', 'true']);
  });

  it('puts unbound cells first', () => {
    expect(sorted([lit('b'), undefined, lit('a')])).toEqual([undefined, 'a', 'b']);
  });

  it('puts numbers before text in a mixed column', () => {
    expect(sorted([lit('n/a'), lit('5', 'integer'), lit('3', 'integer')])).toEqual(['3', '5', 'n/a']);
  });

  it('falls back to text for a value that does not match its datatype', () => {
    expect(sorted([lit('unknown', 'date'), lit('2020-01-01', 'date')])).toEqual(['2020-01-01', 'unknown']);
  });
});
