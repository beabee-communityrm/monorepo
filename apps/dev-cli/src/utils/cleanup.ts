import { createInterface } from 'node:readline/promises';

import type { ProviderObject, StackLocation } from '../types/index.ts';
import { INTEGRATIONS, parseIntegrations } from './integrations.ts';
import { compose } from './run.ts';

/**
 * Delete what the stack created in its integrations' accounts, after listing
 * it and asking for the stack's name: the Stripe test clocks named after it,
 * and its contacts, which the backend removes from the providers
 * @param env The stack's settings, with the integrations' credentials
 * @param yes Delete without asking
 * @returns Whether the stack's data may go: false if the developer declined
 */
export async function removeProviderObjects(
  stack: StackLocation,
  env: NodeJS.Dict<string>,
  yes: boolean
): Promise<boolean> {
  const integrations = parseIntegrations(env.STACK_INTEGRATIONS ?? '');
  const objects: ProviderObject[] = [];
  for (const name of integrations) {
    objects.push(
      ...((await INTEGRATIONS[name].findObjects?.(stack, env)) ?? [])
    );
  }
  const services = [
    ...new Set(
      integrations.flatMap(
        (name) => INTEGRATIONS[name].removeContactsFrom ?? []
      )
    ),
  ];
  if (!objects.length && !services.length) return true;

  const removeContacts = (...args: string[]) =>
    compose(
      stack,
      'run',
      '--rm',
      // Leaves stdin to the confirmation prompt
      '--interactive=false',
      'api_app',
      'yarn',
      'backend-cli',
      'sync',
      'remove-contacts',
      '--from',
      ...services,
      ...args
    );

  console.log(`In the integrations' accounts, ${stack.name} has:`);
  for (const { provider, label } of objects) {
    console.log(`  ${provider}: ${label}`);
  }
  if (services.length) {
    await removeContacts();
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
  if (services.length) {
    await removeContacts('--danger');
  }
  return true;
}
