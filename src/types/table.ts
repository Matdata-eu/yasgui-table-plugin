/**
 * Table Data Types
 */

import { SparqlBinding } from './sparql';

export interface TableRow {
  _id: string; // Unique row identifier
  _rowNum: number; // Row number (1-based)
  _selected?: boolean; // Selection state
  [varName: string]: string | number | boolean | SparqlBinding | undefined;
}

/**
 * A table column (a Tabulator column definition). Declared here without
 * Tabulator's own types, so the published declarations need no types for
 * tabulator-tables.
 */
export interface TableColumn {
  [option: string]: unknown;
  field: string;
  title: string;
  width?: number;
  sorter?: string;
  formatter?: (cell: unknown) => string | HTMLElement;
  headerSort?: boolean;
  resizable?: boolean;
  frozen?: boolean;
}

export interface SelectionRange {
  startRow: number;
  startColumn: number;
  endRow: number;
  endColumn: number;
  cells: Array<{ row: number; col: number; value: string }>;
}
