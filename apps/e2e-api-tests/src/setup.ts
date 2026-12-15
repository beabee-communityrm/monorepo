import { createDevClient } from '@beabee/test-utils';

import { afterAll, beforeAll, beforeEach } from 'vitest';

import { db } from '#utils/database.ts';

// All tests share one address, so each test starts with fresh rate limits
// instead of the counts earlier tests left behind
const dev = createDevClient();

beforeEach(() => dev.clearRateLimits());

beforeAll(() => db.initialize());
afterAll(() => db.destroy());
