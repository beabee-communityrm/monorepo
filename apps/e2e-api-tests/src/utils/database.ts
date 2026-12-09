import { createDataSource } from '@beabee/test-utils/database';

import type { DataSource } from 'typeorm';

function stackDatabaseUrl(): string {
  if (!process.env.BEABEE_DATABASE_URL || !process.env.DB_PORT) {
    throw new Error('BEABEE_DATABASE_URL and DB_PORT must be set');
  }
  // The stack reaches the database by its service name, the tests through the
  // port it publishes
  const url = new URL(process.env.BEABEE_DATABASE_URL);
  url.hostname = 'localhost';
  url.port = process.env.DB_PORT;
  return url.href;
}

/**
 * The test stack's database, for state the API can't set or doesn't expose.
 * `setup.ts` connects it before each test file and closes it afterwards
 */
export const db: DataSource = createDataSource(stackDatabaseUrl());
