import { createReadStream } from 'node:fs';
import { createInterface } from 'node:readline';
import type { Readable } from 'node:stream';
import { createGunzip } from 'node:zlib';

import type { DumpHeader, DumpRow, StackLocation } from '../types/index.ts';
import { readStackEnv } from './env.ts';

const BATCH_SIZE = 1000;

/** A dump file's contents, gunzipped when its name ends in `.gz` */
export function readDumpFile(path: string): Readable {
  const file = createReadStream(path);
  return path.endsWith('.gz') ? file.pipe(createGunzip()) : file;
}

/**
 * Replace the stack database's data with a dump: empty the schema, run the
 * migrations the dump's source has run, insert the dump's rows, then run the
 * remaining migrations on them
 */
export async function loadDump(
  stack: StackLocation,
  dump: Readable
): Promise<void> {
  const env = await readStackEnv(stack.root);
  if (!env) {
    throw new Error(`${stack.root} has no stack yet: run stack up first`);
  }
  // Loaded only here: test-utils needs core's build
  const { createDataSource, stackDatabaseUrl } =
    await import('@beabee/test-utils/database');
  const { migrations } = await import('@beabee/test-utils/migrations');

  const lines = createInterface({ input: dump, crlfDelay: Infinity })[
    Symbol.asyncIterator
  ]();
  const firstLine = await lines.next();
  // The first line of a dump
  const header = JSON.parse(String(firstLine.value)) as DumpHeader;
  if (header.format !== 2) {
    throw new Error(
      `This checkout can't read dumps of format ${header.format}: export the source again`
    );
  }
  const checkoutMigrations = migrations.map(({ name }) => name);
  const missing = header.migrations.filter(
    (name) => !checkoutMigrations.includes(name)
  );
  if (missing.length > 0) {
    throw new Error(
      `This checkout lacks the dump's migrations ${missing.join(', ')}: check out a newer commit`
    );
  }

  const reset = await createDataSource(stackDatabaseUrl(env)).initialize();
  await reset.query('DROP SCHEMA public CASCADE; CREATE SCHEMA public');
  await reset.destroy();

  // A new connection, as connecting installs the extensions the entities use
  const db = createDataSource(stackDatabaseUrl(env));
  db.setOptions({
    migrations: migrations.filter(({ name }) =>
      header.migrations.includes(name)
    ),
  });
  await db.initialize();
  try {
    await db.runMigrations();

    await db.transaction(async (manager) => {
      // Migrations write default rows, which the dump's rows replace
      const tables: { tablename: string }[] = await manager.query(
        "SELECT tablename FROM pg_tables WHERE schemaname = 'public' AND tablename <> 'migrations'"
      );
      await manager.query(
        `TRUNCATE ${tables.map(({ tablename }) => db.driver.escape(tablename)).join(', ')} CASCADE`
      );

      const columns: { table_name: string; column_name: string }[] =
        await manager.query(
          "SELECT table_name, column_name FROM information_schema.columns WHERE table_schema = 'public'"
        );
      const columnsByTable = new Map<string, Set<string>>();
      for (const { table_name, column_name } of columns) {
        columnsByTable.set(
          table_name,
          (columnsByTable.get(table_name) ?? new Set()).add(column_name)
        );
      }

      let batch: DumpRow['row'][] = [];
      let batchTable = '';
      let count = 0;
      const insertBatch = async (): Promise<void> => {
        if (batch.length === 0) return;
        const table = db.driver.escape(batchTable);
        await manager.query(
          `INSERT INTO ${table} SELECT * FROM json_populate_recordset(null::${table}, $1)`,
          [JSON.stringify(batch)]
        );
        count += batch.length;
        batch = [];
      };
      for await (const line of lines) {
        if (!line) continue;
        // A line of a dump after the header
        const { table, row } = JSON.parse(line) as DumpRow;
        // json_populate_recordset leaves out keys without a column
        const unknown = Object.keys(row).filter(
          (key) => !columnsByTable.get(table)?.has(key)
        );
        if (unknown.length > 0) {
          throw new Error(
            `The stack's schema has no ${unknown.map((key) => `${table}.${key}`).join(', ')}, which the dump has`
          );
        }
        if (table !== batchTable || batch.length === BATCH_SIZE) {
          await insertBatch();
          batchTable = table;
        }
        batch.push(row);
      }
      await insertBatch();
      console.log(`Loaded ${count} rows`);
    });
  } finally {
    await db.destroy();
  }

  const migrated = createDataSource(stackDatabaseUrl(env));
  migrated.setOptions({ migrations });
  await migrated.initialize();
  try {
    await migrated.runMigrations();
  } finally {
    await migrated.destroy();
  }
}
