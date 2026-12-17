import type { DataSource } from '@beabee/test-utils/database';

/** A read-only connection to the database in `SOURCE_DATABASE_URL` */
export async function connectSource(): Promise<DataSource> {
  const url = process.env.SOURCE_DATABASE_URL;
  if (!url) {
    throw new Error(
      'Set SOURCE_DATABASE_URL to the source database, see the dev-cli README'
    );
  }
  // Loaded only here: test-utils needs core's build
  const { createReadOnlyDataSource } =
    await import('@beabee/test-utils/database');
  return createReadOnlyDataSource(url).initialize();
}
