import {
  createDataSource,
  stackDatabaseUrl,
} from '@beabee/test-utils/database';
import { createSeeder } from '@beabee/test-utils/seed';

/**
 * The test stack's database, for state the API can't set or doesn't expose.
 * `setup.ts` connects it before each test file and closes it afterwards
 */
export const db = createDataSource(stackDatabaseUrl(process.env));

/** The factories, writing through `db` */
export const seed = createSeeder(db.manager);
