import type { DataSource } from '@beabee/test-utils/database';

import { once } from 'node:events';
import type { Writable } from 'node:stream';

import type {
  DumpHeader,
  DumpRow,
  ExportTable,
  Row,
  Rule,
} from '../../types/index.ts';
import { keep, seeded } from './fake.ts';
import { rules } from './rules.ts';

const BATCH_SIZE = 1000;

async function writeLine(
  out: Writable,
  line: DumpHeader | DumpRow
): Promise<void> {
  if (!out.write(JSON.stringify(line) + '\n')) await once(out, 'drain');
}

/** Tables in an order where every table comes after those it references */
function sortByForeignKeys(
  tables: string[],
  references: Map<string, Set<string>>
): string[] {
  const sorted: string[] = [];
  const pending = new Set(tables);
  while (pending.size > 0) {
    const ready = [...pending].filter((name) =>
      [...(references.get(name) ?? [])].every(
        (target) => target === name || !pending.has(target)
      )
    );
    if (ready.length === 0) {
      throw new Error(`Foreign keys form a cycle: ${[...pending].join(', ')}`);
    }
    for (const name of ready.sort()) {
      sorted.push(name);
      pending.delete(name);
    }
  }
  return sorted;
}

/**
 * Pick each exported column's rule, or throw naming every table and column
 * without one. `keep` names tables or `table.column`s to export as they are
 */
function planTables(
  columnsByTable: Map<string, string[]>,
  foreignKeys: Set<string>,
  kept: string[]
): ExportTable[] {
  const problems: string[] = [];
  for (const entry of kept) {
    const [tableName = '', column] = entry.split('.');
    const tableRules = rules[tableName];
    const columns = columnsByTable.get(tableName);
    if (!columns || !tableRules) {
      problems.push(`--keep ${entry}: the source has no table ${tableName}`);
    } else if (tableRules === 'drop') {
      problems.push(`--keep ${entry}: ${tableName} is never exported`);
    } else if (column && !columns.includes(column)) {
      problems.push(`--keep ${entry}: ${tableName} has no column ${column}`);
    } else if (column && tableRules.neverKept?.includes(column)) {
      problems.push(`--keep ${entry}: ${entry} is never exported as it is`);
    }
  }

  const tables: ExportTable[] = [];
  for (const [name, columnNames] of columnsByTable) {
    const tableRules = rules[name];
    if (!tableRules) {
      problems.push(`${name} has no rules`);
      continue;
    }
    if (tableRules === 'drop') continue;

    const columns = new Map<string, Rule>();
    for (const column of columnNames) {
      const rule =
        (kept.includes(name) || kept.includes(`${name}.${column}`)) &&
        !tableRules.neverKept?.includes(column)
          ? keep
          : (tableRules.columns[column] ??
            tableRules.formerColumns?.[column] ??
            (foreignKeys.has(`${name}.${column}`)
              ? keep
              : tableRules.otherColumns));
      if (rule) {
        columns.set(column, rule);
      } else {
        problems.push(`${name}.${column} has no rule`);
      }
    }
    tables.push({ name, rules: tableRules, columns });
  }

  if (problems.length > 0) {
    throw new Error(
      `Can't export the source:\n  ${problems.join('\n  ')}\n` +
        'The rules are in apps/dev-cli/src/utils/anonymise/rules.ts'
    );
  }
  return tables;
}

function applyRules(table: ExportTable, row: Row): Row {
  return Object.fromEntries(
    Object.entries(row).map(([column, value]) => {
      const rule = table.columns.get(column);
      return [
        column,
        rule && value !== null
          ? rule(value, { row, chance: seeded(value) })
          : value,
      ];
    })
  );
}

/**
 * Write the source database to `out` as NDJSON: a header line, then one line
 * per row with every column's rule applied, tables in foreign key order. It
 * reads one snapshot, so the rows are consistent across tables
 */
export async function exportSource(
  db: DataSource,
  out: Writable,
  kept: string[]
): Promise<void> {
  const runner = db.createQueryRunner();
  await runner.startTransaction('REPEATABLE READ');
  try {
    const columnRows: { table: string; column: string }[] = await runner.query(
      `SELECT table_name AS "table", column_name AS "column"
       FROM information_schema.columns WHERE table_schema = 'public'
       ORDER BY table_name, ordinal_position`
    );
    const columnsByTable = new Map<string, string[]>();
    for (const { table, column } of columnRows) {
      columnsByTable.set(table, [...(columnsByTable.get(table) ?? []), column]);
    }

    const foreignKeyRows: { table: string; column: string; target: string }[] =
      await runner.query(
        `SELECT k.conrelid::regclass::text AS "table", a.attname AS "column",
           k.confrelid::regclass::text AS target
         FROM pg_constraint k
         JOIN pg_attribute a
           ON a.attrelid = k.conrelid AND a.attnum = ANY(k.conkey)
         WHERE k.contype = 'f'`
      );
    const foreignKeys = new Set<string>();
    const references = new Map<string, Set<string>>();
    for (const { table, column, target } of foreignKeyRows) {
      foreignKeys.add(`${table}.${column}`);
      references.set(table, (references.get(table) ?? new Set()).add(target));
    }

    const tables = planTables(columnsByTable, foreignKeys, kept);
    const order = sortByForeignKeys(
      tables.map(({ name }) => name),
      references
    );

    const [lastMigration]: { name: string }[] = await runner.query(
      'SELECT name FROM migrations ORDER BY timestamp DESC LIMIT 1'
    );
    await writeLine(out, {
      format: 1,
      exportedAt: new Date().toISOString(),
      migration: lastMigration?.name ?? null,
      kept,
    });

    for (const name of order) {
      const table = tables.find((t) => t.name === name);
      if (!table) continue;
      await runner.query(
        `DECLARE export_rows NO SCROLL CURSOR FOR
         SELECT row_to_json(t) AS row FROM ${db.driver.escape(name)} t`
      );
      let count = 0;
      for (;;) {
        const batch: { row: Row }[] = await runner.query(
          `FETCH ${BATCH_SIZE} FROM export_rows`
        );
        if (batch.length === 0) break;
        for (const { row } of batch) {
          if (table.rules.skipRow?.(row)) continue;
          await writeLine(out, { table: name, row: applyRules(table, row) });
          count++;
        }
      }
      await runner.query('CLOSE export_rows');
      console.log(`  ${name}: ${count} rows`);
    }
  } finally {
    await runner.rollbackTransaction();
    await runner.release();
  }
}
