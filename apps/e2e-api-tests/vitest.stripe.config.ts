import { existsSync } from 'fs';
import { resolve } from 'path';
import { defineConfig } from 'vitest/config';

// The Stripe key and the test stack's URLs and ports, from the .env that
// stack up writes
const envFile = resolve(__dirname, '../..', '.env');
if (existsSync(envFile)) {
  process.loadEnvFile(envFile);
}

export default defineConfig({
  test: {
    include: ['src/tests/stripe/**/*.test.ts'],

    environment: 'node',

    setupFiles: ['src/setup.ts'],

    fileParallelism: false,

    // Advancing a test clock and the webhooks that follow take a while
    testTimeout: 300000,
  },
});
