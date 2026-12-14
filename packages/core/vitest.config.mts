import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { parseEnv } from 'node:util';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['src/**/*.test.ts'],
    environment: 'node',
    // Unit tests need a config that loads, not a stack's settings. The
    // example's NODE_ENV=development would replace vitest's test
    env: {
      ...parseEnv(
        readFileSync(resolve(import.meta.dirname, '../../.env.example'), 'utf8')
      ),
      NODE_ENV: 'test',
    },
  },
});
