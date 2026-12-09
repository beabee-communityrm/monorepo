import { createDataSource } from '@beabee/test-utils/database';

import type { DataSource } from 'typeorm';

let dataSource: DataSource | undefined;

/**
 * The test stack's database, for state the API can't set or doesn't expose
 */
export async function getDataSource(): Promise<DataSource> {
  if (!dataSource) {
    if (!process.env.BEABEE_DATABASE_URL || !process.env.DB_PORT) {
      throw new Error('BEABEE_DATABASE_URL and DB_PORT must be set');
    }
    // The stack reaches the database by its service name, the tests through the
    // port it publishes
    const url = new URL(process.env.BEABEE_DATABASE_URL);
    url.hostname = 'localhost';
    url.port = process.env.DB_PORT;
    dataSource = await createDataSource(url.href).initialize();
  }
  return dataSource;
}

export async function closeDataSource(): Promise<void> {
  await dataSource?.destroy();
  dataSource = undefined;
}
