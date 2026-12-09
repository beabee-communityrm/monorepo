import { api } from '@beabee/test-utils/test-data';

import { afterAll, beforeEach } from 'vitest';

import { closeDataSource } from '#utils/database.ts';

// All tests share one address, so each test starts with fresh rate limits
// instead of the counts earlier tests left behind
beforeEach(async () => {
  const res = await fetch(
    `${api.host}${api.path}/dev/clear-rate-limiter-cache`,
    {
      method: 'POST',
    }
  );
  if (!res.ok) {
    throw new Error(`Clearing the rate limits failed with ${res.status}`);
  }
});

afterAll(closeDataSource);
