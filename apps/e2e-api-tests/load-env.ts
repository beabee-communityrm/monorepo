import { existsSync } from 'fs';
import { resolve } from 'path';

/**
 * Load the root env files the test stack runs with. Variables that are
 * already set are kept, so the files are read from highest to lowest
 * precedence.
 */
export function loadEnv(): void {
  for (const name of ['.env.test.local', '.env.test', '.env']) {
    const file = resolve(__dirname, '../..', name);
    if (existsSync(file)) {
      process.loadEnvFile(file);
    }
  }
}
