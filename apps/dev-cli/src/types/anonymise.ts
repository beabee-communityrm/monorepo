import type Chance from 'chance';

/** A row as `row_to_json` returns it */
export type Row = Record<string, unknown>;

export interface RuleContext {
  /** The row the value is from, as it is in the source */
  row: Row;
  /** Random values seeded by the value, so equal values get equal replacements */
  chance: Chance.Chance;
}

/** Turns a column's value, never null, into the value to export */
export type Rule = (value: unknown, context: RuleContext) => unknown;

/** Rules for an entity's columns, checked against its properties */
export type ColumnRules<T> = { [K in keyof T & string]?: Rule };

export interface TableRules {
  /** Rules by column name. Foreign key columns are kept without one */
  columns: Partial<Record<string, Rule>>;
  /** Rules for columns that only older schemas have, by column name */
  formerColumns?: Partial<Record<string, Rule>>;
  /** The rule for columns without one; without it, such a column stops the export */
  otherColumns?: Rule;
  /** Rows to leave out */
  skipRow?: (row: Row) => boolean;
  /** Columns exported through their rules even when the table is kept */
  neverKept?: string[];
}

export type TableOptions = Omit<TableRules, 'columns'>;

/** A table of the source with the rule picked for each of its columns */
export interface ExportTable {
  name: string;
  rules: TableRules;
  columns: Map<string, Rule>;
}

/** How a table is exported: by its rules, or not at all */
export type TableExport = TableRules | 'drop';

/** The first line of a dump */
export interface DumpHeader {
  format: 2;
  exportedAt: string;
  /** The migrations the source has run, oldest first */
  migrations: string[];
  /** Tables and `table.column`s exported without their rules */
  kept: string[];
}

/** A line of a dump after the header */
export interface DumpRow {
  table: string;
  row: Row;
}
