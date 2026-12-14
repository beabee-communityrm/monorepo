import {
  createDataSource,
  stackDatabaseUrl,
} from '@beabee/test-utils/database';

/**
 * The test stack's database, for state the API can't set or doesn't expose.
 * `setup.ts` connects it before each test file and closes it afterwards
 */
export const db = createDataSource(stackDatabaseUrl(process.env));
