import { connectSource } from '../utils/source.ts';

/**
 * Print the source database's last migration, whether this checkout can load
 * its data, and the row count of each table
 */
export async function sourceCheck(): Promise<void> {
  // Loaded only here: test-utils needs core's build
  const { migrations } = await import('@beabee/test-utils/migrations');
  const checkoutMigrations = migrations.map(({ name }) => name);

  const db = await connectSource();
  try {
    const sourceMigrations: string[] = (
      await db.query('SELECT name FROM migrations ORDER BY timestamp')
    ).map(({ name }: { name: string }) => name);
    const missing = sourceMigrations.filter(
      (name) => !checkoutMigrations.includes(name)
    );
    const pending = checkoutMigrations.filter(
      (name) => !sourceMigrations.includes(name)
    );

    console.log(`Last migration: ${sourceMigrations.at(-1)}`);
    if (missing.length > 0) {
      console.log(
        `This checkout lacks ${missing.length} of the source's migrations, so it can't load its data: ${missing.join(', ')}`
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
