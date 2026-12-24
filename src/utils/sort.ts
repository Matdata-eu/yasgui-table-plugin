/**
 * Sorting of SPARQL bindings by datatype
 */

import { SparqlBinding } from '../types/sparql.js';

const XSD = 'http://www.w3.org/2001/XMLSchema#';

const NUMERIC_DATATYPES = new Set(
  [
    'integer',
    'decimal',
    'float',
    'double',
    'int',
    'long',
    'short',
    'byte',
    'nonNegativeInteger',
    'nonPositiveInteger',
    'positiveInteger',
    'negativeInteger',
    'unsignedLong',
    'unsignedInt',
    'unsignedShort',
    'unsignedByte',
  ].map((name) => XSD + name)
);

const TEMPORAL_DATATYPES = new Set(
  ['dateTime', 'dateTimeStamp', 'date', 'time', 'gYear', 'gYearMonth'].map((name) => XSD + name)
);

const BOOLEAN_DATATYPE = XSD + 'boolean';

/** A plain number, as an endpoint may send it without a datatype. */
const PLAIN_NUMBER = /^[+-]?(\d+(\.\d*)?|\.\d+)([eE][+-]?\d+)?$/;

/** Order of the kinds of value when a column mixes them. */
const enum Kind {
  Unbound = 0,
  Number = 1,
  Temporal = 2,
  Boolean = 3,
  Text = 4,
}

interface SortKey {
  kind: Kind;
  num: number;
  text: string;
}

const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });

/**
 * Milliseconds for an xsd:date, dateTime, time, gYear or gYearMonth value, or
 * NaN when it can't be read.
 */
function parseTemporal(value: string, datatype: string): number {
  const v = value.trim();
  if (datatype === XSD + 'time') {
    return Date.parse(`1970-01-01T${v}${/(Z|[+-]\d\d:\d\d)$/.test(v) ? '' : 'Z'}`);
  }
  if (datatype === XSD + 'date' || datatype === XSD + 'gYearMonth' || datatype === XSD + 'gYear') {
    // xsd:date may carry a time zone ("2024-01-15Z", "2024-01-15+02:00"),
    // which Date.parse doesn't accept on a date alone: the day is what counts.
    const m = /^(-?\d{4,})(-\d\d)?(-\d\d)?/.exec(v);
    if (!m) return NaN;
    const year = Number(m[1]);
    const month = m[2] ? Number(m[2].slice(1)) - 1 : 0;
    const day = m[3] ? Number(m[3].slice(1)) : 1;
    // setUTCFullYear, unlike Date.UTC, keeps years 0-99 as they are.
    const date = new Date(0);
    date.setUTCFullYear(year, month, day);
    return date.getTime();
  }
  // dateTime: values without a time zone are all read the same way, so their
  // order holds.
  return Date.parse(v);
}

function sortKey(binding: SparqlBinding | undefined): SortKey {
  if (!binding || binding.value === undefined || binding.value === null) {
    return { kind: Kind.Unbound, num: 0, text: '' };
  }
  const value = String(binding.value);
  if (binding.type === 'literal' || (binding.type as string) === 'typed-literal') {
    const datatype = binding.datatype;
    if (datatype && NUMERIC_DATATYPES.has(datatype)) {
      const num = Number(value.trim());
      if (!Number.isNaN(num)) return { kind: Kind.Number, num, text: value };
    } else if (datatype && TEMPORAL_DATATYPES.has(datatype)) {
      const num = parseTemporal(value, datatype);
      if (!Number.isNaN(num)) return { kind: Kind.Temporal, num, text: value };
    } else if (datatype === BOOLEAN_DATATYPE) {
      const v = value.trim();
      if (v === 'true' || v === '1') return { kind: Kind.Boolean, num: 1, text: value };
      if (v === 'false' || v === '0') return { kind: Kind.Boolean, num: 0, text: value };
    } else if (!datatype && PLAIN_NUMBER.test(value.trim())) {
      return { kind: Kind.Number, num: Number(value.trim()), text: value };
    }
  }
  return { kind: Kind.Text, num: 0, text: value };
}

/**
 * Compare two bindings for sorting. Numbers sort numerically, dates and times
 * chronologically, booleans false before true; everything else (strings,
 * IRIs, blank nodes, values that can't be read) sorts as natural text, so
 * "item2" comes before "item10". Unbound cells come first, as in SPARQL
 * ORDER BY. When a column mixes kinds, numbers come before dates, dates before
 * booleans and booleans before text.
 */
export function compareBindings(a: SparqlBinding | undefined, b: SparqlBinding | undefined): number {
  const ka = sortKey(a);
  const kb = sortKey(b);
  if (ka.kind !== kb.kind) return ka.kind - kb.kind;
  if (ka.kind === Kind.Text) return collator.compare(ka.text, kb.text);
  if (ka.num !== kb.num) return ka.num < kb.num ? -1 : 1;
  return collator.compare(ka.text, kb.text);
}
