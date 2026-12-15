import 'reflect-metadata';

import { setTimeout as sleep } from 'node:timers/promises';
import {
  DataSource,
  EntityManager,
  EntityTarget,
  ObjectLiteral,
  QueryRunner,
  Repository,
  SelectQueryBuilder,
} from 'typeorm';

import config from './config/config.js';
import { entities } from './entities.js';
import { log as mainLogger } from './logging.js';
import { migrations } from './migrations.js';
import { useUtcTimestamps } from './utils/db.js';

const log = mainLogger.child({ app: 'database' });

useUtcTimestamps();

export const dataSource: DataSource = new DataSource({
  type: 'postgres',
  url: config.databaseUrl,
  logging: config.logging.includes('database'),
  entities,
  migrations,
});

export function runTransaction<T>(
  runInTransaction: (em: EntityManager) => Promise<T>
): Promise<T> {
  return dataSource.transaction(runInTransaction);
}

export function getRepository<Entity extends ObjectLiteral>(
  target: EntityTarget<Entity>
): Repository<Entity> {
  return dataSource.getRepository(target);
}

export function createQueryBuilder<Entity extends ObjectLiteral>(
  entityClass: EntityTarget<Entity>,
  alias: string,
  queryRunner?: QueryRunner
): SelectQueryBuilder<Entity>;
export function createQueryBuilder(
  queryRunner?: QueryRunner
): SelectQueryBuilder<any>;
export function createQueryBuilder<Entity extends ObjectLiteral>(
  arg1?: EntityTarget<Entity> | QueryRunner,
  alias?: string,
  queryRunner?: QueryRunner
): SelectQueryBuilder<Entity> {
  if (alias) {
    return dataSource.createQueryBuilder(
      arg1 as EntityTarget<Entity>,
      alias,
      queryRunner
    );
  } else {
    return dataSource.createQueryBuilder(arg1 as QueryRunner);
  }
}

// Twice the longest measured Postgres primary switchover
const CONNECT_RETRY_MS = 60_000;

const TRANSIENT_ERROR_CODES = [
  'ECONNREFUSED',
  'ECONNRESET',
  'ETIMEDOUT',
  'EAI_AGAIN',
  'ENOTFOUND',
  '57P03', // cannot_connect_now
  '57P01', // admin_shutdown
];

function isTransientError(error: unknown): boolean {
  return (
    error instanceof Error &&
    'code' in error &&
    TRANSIENT_ERROR_CODES.includes(String(error.code))
  );
}

export async function connect(): Promise<void> {
  const deadline = Date.now() + CONNECT_RETRY_MS;
  for (let delay = 1000; ; delay = Math.min(delay * 2, 10_000)) {
    try {
      await dataSource.initialize();
      log.info('Connected to database');
      return;
    } catch (error) {
      if (!isTransientError(error) || Date.now() + delay > deadline) {
        log.error('Error connecting to database', error);
        process.exit(1);
      }
      log.warning(`Database unreachable, retrying in ${delay / 1000}s`, error);
      await sleep(delay);
    }
  }
}

export async function close(): Promise<void> {
  await dataSource.destroy();
}
