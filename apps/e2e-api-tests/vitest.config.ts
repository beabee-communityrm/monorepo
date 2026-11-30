import { configDefaults, defineConfig } from 'vitest/config';

import { loadEnv } from './load-env';

// The stack's ports and database URL come from the root env files
loadEnv();

export default defineConfig({
  test: {
    include: ['src/**/*.test.ts'],
    // The Stripe tests have their own config and script
    exclude: [...configDefaults.exclude, 'src/tests/stripe/**'],

    environment: 'node',

    // Tests share one running stack, so state one file changes (e.g. the
    // newsletter groups) must not leak into another file mid-run
    fileParallelism: false,

    testTimeout: 10000,
  },
});
