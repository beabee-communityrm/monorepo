import { readdir } from 'node:fs/promises';
import { join } from 'node:path';

import { getStackLocation } from '../utils/stack.ts';

/**
 * Print the source database's last migration, whether this checkout can load
 * its data, and the row count of each table
 */
export async function sourceCheck(): Promise<void> {
  // From core's file names, as importing its migrations loads its config
  const migrationFiles = await readdir(
    join(getStackLocation().root, 'packages/core/src/migrations')
  );
  const checkoutTimestamps = migrationFiles.map((file) => file.split('-')[0]);

  const url = process.env.SOURCE_DATABASE_URL;
  if (!url) {
    throw new Error(
      'Set SOURCE_DATABASE_URL to the source database, see the dev-cli README'
    );
  }
  // Loaded only here: test-utils needs core's build
  const { createReadOnlyDataSource } =
    await import('@beabee/test-utils/database');
  const db = await createReadOnlyDataSource(url).initialize();
  try {
    const sourceMigrations: { name: string; timestamp: string }[] =
      await db.query(
        'SELECT name, timestamp::text FROM migrations ORDER BY timestamp'
      );
    const sourceTimestamps = sourceMigrations.map(({ timestamp }) => timestamp);
    const missing = sourceMigrations.filter(
      ({ timestamp }) => !checkoutTimestamps.includes(timestamp)
    );
    const pending = checkoutTimestamps.filter(
      (timestamp) => !sourceTimestamps.includes(timestamp)
    );

    console.log(`Last migration: ${sourceMigrations.at(-1)?.name}`);
    if (missing.length > 0) {
      console.log(
        `This checkout lacks ${missing.length} of the source's migrations, so it can't load its data: ${missing.map(({ name }) => name).join(', ')}`
      );
    } else {
      console.log(
        `This checkout has all of the source's migrations, and ${pending.length} more that would run after loading`
      );
    }

    const tables: { tablename: string }[] = await db.query(
      "SELECT tablename FROM pg_tables WHERE schemaname = 'public' ORDER BY tablename"
    );
    const width = Math.max(...tables.map(({ tablename }) => tablename.length));
    console.log('\nRows');
    for (const { tablename } of tables) {
      const [{ count }]: { count: number }[] = await db.query(
        `SELECT count(*)::int AS count FROM ${db.driver.escape(tablename)}`
      );
      console.log(`  ${tablename.padEnd(width)}  ${count}`);
    }
  } finally {
    await db.destroy();
  }
}
