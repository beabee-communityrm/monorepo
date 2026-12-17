import 'reflect-metadata';

import { entities } from '@beabee/core/entities';
import { useUtcTimestamps } from '@beabee/core/utils/db';

import { DataSource } from 'typeorm';

export type { DataSource };

// Tests and seeders get the entities and their enums from here, not from core,
// so they write rows directly and don't reach for core's services
export * from '@beabee/core/models';
export { PaymentProviderName } from '@beabee/core/type';
export { migrations } from '@beabee/core/migrations';

/**
 * The database URL of the stack whose settings are given, through the port
 * it publishes: the stack's services reach it by its service name instead
 */
export function stackDatabaseUrl(env: NodeJS.Dict<string>): string {
  if (!env.BEABEE_DATABASE_URL || !env.DB_PORT) {
    throw new Error('BEABEE_DATABASE_URL and DB_PORT must be set');
  }
  const url = new URL(env.BEABEE_DATABASE_URL);
  url.hostname = 'localhost';
  url.port = env.DB_PORT;
  return url.href;
}

/**
 * Create a connection to a local stack's database that reads and writes
 * through the core entities. Call `initialize()` before using it
 * @param databaseUrl Must point at `localhost` or a `*.localhost` name
 */
export function createDataSource(databaseUrl: string): DataSource {
  const { hostname } = new URL(databaseUrl);
  if (hostname !== 'localhost' && !hostname.endsWith('.localhost')) {
    throw new Error(
      `Refusing to connect to the database at ${hostname}, only localhost is allowed`
    );
  }
  useUtcTimestamps();
  return new DataSource({ type: 'postgres', url: databaseUrl, entities });
}

/**
 * Create a connection without entities in which every transaction is
 * read-only. Call `initialize()` before using it
 */
export function createReadOnlyDataSource(databaseUrl: string): DataSource {
  return new DataSource({
    type: 'postgres',
    url: databaseUrl,
    extra: { options: '-c default_transaction_read_only=on' },
  });
}
