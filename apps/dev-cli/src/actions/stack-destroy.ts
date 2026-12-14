import { rm } from 'node:fs/promises';
import { join } from 'node:path';

import { readStackEnv } from '../utils/env.ts';
import { compose } from '../utils/run.ts';
import { getStackLocation } from '../utils/stack.ts';

/**
 * Remove the checkout's stack with its data and its `.env`, so the next
 * `stack up` starts with new ports and no integrations
 */
export async function stackDestroy(): Promise<void> {
  const stack = getStackLocation();
  await compose(stack, 'down', '--volumes');
  // Refuses a .env that stack up didn't write, so that one is kept
  if (await readStackEnv(stack.root)) {
    await rm(join(stack.root, '.env'));
  }
}
