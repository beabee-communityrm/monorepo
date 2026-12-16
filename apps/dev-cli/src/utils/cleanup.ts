import { createInterface } from 'node:readline/promises';

import type { ProviderObject, StackLocation } from '../types/index.ts';
import { INTEGRATIONS, parseIntegrations } from './integrations.ts';

/**
 * What the stack created in the accounts of its enabled integrations: the
 * Stripe test clocks named after it, and everything else whose email starts
 * with `<stack>+`, the stack's personas and contacts made by hand alike
 * @param env The stack's settings, with the integrations' credentials
 */
async function findProviderObjects(
  stack: StackLocation,
  env: NodeJS.Dict<string>
): Promise<ProviderObject[]> {
  const objects = new Map<string, ProviderObject>();
  for (const name of parseIntegrations(env.STACK_INTEGRATIONS ?? '')) {
    for (const object of (await INTEGRATIONS[name].findObjects?.(stack, env)) ??
      []) {
      // Integrations sharing a provider find the same objects
      objects.set(`${object.provider} ${object.label}`, object);
    }
  }
  return [...objects.values()];
}

/**
 * Delete what the stack created in its integrations' accounts, after listing
 * it and asking for the stack's name
 * @param env The stack's settings, with the integrations' credentials
 * @param yes Delete without asking
 * @returns Whether the stack's data may go: false if the developer declined
 */
export async function removeProviderObjects(
  stack: StackLocation,
  env: NodeJS.Dict<string>,
  yes: boolean
): Promise<boolean> {
  const objects = await findProviderObjects(stack, env);
  if (!objects.length) return true;

  console.log(`In the integrations' accounts, ${stack.name} has:`);
  for (const { provider, label } of objects) {
    console.log(`  ${provider}: ${label}`);
  }
  if (!yes) {
    const prompt = createInterface({
      input: process.stdin,
      output: process.stdout,
    });
    const answer = await prompt.question(
      `Type ${stack.name} to delete these and the stack's data: `
    );
    prompt.close();
    if (answer.trim() !== stack.name) {
      console.log('Nothing deleted');
      return false;
    }
  }
  for (const { remove } of objects) {
    await remove();
  }
  console.log(`Deleted ${objects.length} objects`);
  return true;
}
