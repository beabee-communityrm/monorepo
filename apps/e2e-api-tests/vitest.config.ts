import { existsSync } from 'fs';
import { resolve } from 'path';
import { configDefaults, defineConfig } from 'vitest/config';

// The test stack's URLs and ports, from the .env that stack up writes
const envFile = resolve(__dirname, '../..', '.env');
if (existsSync(envFile)) {
  process.loadEnvFile(envFile);
}

export default defineConfig({
  test: {
    include: ['src/**/*.test.ts'],
    // The Stripe tests have their own config and script
    exclude: [...configDefaults.exclude, 'src/tests/stripe/**'],

    environment: 'node',

    setupFiles: ['src/setup.ts'],

    // Tests share one running stack, so state one file changes (e.g. the
    // newsletter groups) must not leak into another file mid-run
    fileParallelism: false,

    testTimeout: 10000,
  },
});
