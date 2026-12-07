import { existsSync } from 'fs';
import { resolve } from 'path';
import { defineConfig } from 'vitest/config';

// The Stripe key and the stack's settings come from the root env files.
// Variables that are already set are kept, so .env.test goes first to take
// precedence over .env
for (const name of ['.env.test', '.env']) {
  const file = resolve(__dirname, '../..', name);
  // Tests run commands in the stack they find by its project name. The name
  // in .env is the development stack's, so it is never taken from there
  const hasProjectName = !!process.env.COMPOSE_PROJECT_NAME;
  if (existsSync(file)) {
    process.loadEnvFile(file);
  }
  if (name === '.env' && !hasProjectName) {
    delete process.env.COMPOSE_PROJECT_NAME;
  }
}

export default defineConfig({
  test: {
    include: ['src/tests/stripe/**/*.test.ts'],

    environment: 'node',

    setupFiles: ['src/setup.ts'],

    // Each file works on its own contacts and test clocks. The tests wait for
    // Stripe and use little CPU, so the files don't need a core each
    maxWorkers: 10,

    // Advancing a test clock and the webhooks that follow take a while
    testTimeout: 300000,
  },
});
