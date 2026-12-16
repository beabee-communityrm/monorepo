import type { ProviderObject, StackLocation } from '../types/index.ts';

/** The stack's test clocks, named by its seeding, each with its customers */
export async function findStripeClocks(
  stack: StackLocation,
  env: NodeJS.Dict<string>
): Promise<ProviderObject[]> {
  const { createStripe, deleteTestClock } =
    await import('@beabee/test-utils/stripe');
  const stripe = createStripe(env.BEABEE_STRIPE_SECRETKEY ?? '');
  const name = `beabee ${stack.name}`;
  const clocks: ProviderObject[] = [];
  for await (const clock of stripe.testHelpers.testClocks.list({
    limit: 100,
  })) {
    if (clock.name === name) {
      clocks.push({
        provider: 'Stripe',
        label: `test clock ${clock.id}, with its customers`,
        remove: () => deleteTestClock(stripe, clock.id),
      });
    }
  }
  return clocks;
}
