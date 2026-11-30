import { defineConfig } from 'vitest/config';

import { loadEnv } from './load-env';

// The Stripe key and the stack's settings come from the root env files
loadEnv();

export default defineConfig({
  test: {
    include: ['src/tests/stripe/**/*.test.ts'],

    environment: 'node',

    fileParallelism: false,

    // Advancing a test clock and the webhooks that follow take a while
    testTimeout: 300000,
  },
});
