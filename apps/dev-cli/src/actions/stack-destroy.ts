import { rm } from 'node:fs/promises';
import { join } from 'node:path';

import type { StackDestroyArgs } from '../types/index.ts';
import { removeProviderObjects } from '../utils/cleanup.ts';
import { readStackEnv } from '../utils/env.ts';
import { compose } from '../utils/run.ts';
import { getStackLocation } from '../utils/stack.ts';

/**
 * Remove the checkout's stack with its data and its `.env`, so the next
 * `stack up` starts with new ports and no integrations. First what the
 * stack created in its integrations' shared accounts, after a confirmation
 */
export async function stackDestroy({ yes }: StackDestroyArgs): Promise<void> {
  const stack = getStackLocation();
  // Refuses a .env that stack up didn't write, so that one is kept
  const env = await readStackEnv(stack.root);
  if (env && !(await removeProviderObjects(stack, env, yes))) return;

  await compose(stack, 'down', '--volumes');
  if (env) {
    await rm(join(stack.root, '.env'));
  }
}
