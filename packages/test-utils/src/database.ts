import 'reflect-metadata';

import { entities } from '@beabee/core/entities';

import { DataSource } from 'typeorm';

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
  return new DataSource({ type: 'postgres', url: databaseUrl, entities });
}
