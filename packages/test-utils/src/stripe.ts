import {
  ContributionPeriod,
  MembershipStatus,
  PaymentMethod,
  PaymentStatus,
} from '@beabee/beabee-common';
import { ContactContribution } from '@beabee/core/models';
import { PaymentProviderName } from '@beabee/core/type';

import { randomUUID } from 'node:crypto';
import Stripe from 'stripe';

import type { ContactFactoryOptions } from './types/seed.ts';
import type {
  ClockContact,
  ClockContributor,
  StripeContributorOptions,
  StripeSeedContext,
} from './types/stripe.ts';
import { waitFor } from './utils/wait.ts';

export type * from './types/stripe.ts';

export const DAY = 24 * 60 * 60;

/**
 * Stripe's test bank accounts for SEPA Direct Debit. Stripe takes at least
 * three minutes of real time to settle a payment from the slow ones, which
 * leaves time to act while the payment is pending
 */
export const SEPA_IBAN = {
  paid: 'DE89370400440532013000',
  paidSlowly: 'DE08370400440532013003',
  failed: 'DE62370400440532013001',
  failedSlowly: 'DE78370400440532013004',
};

/** A Stripe client that refuses to work on anything but test data */
export function createStripe(secretKey: string): Stripe {
  // Secret and restricted keys both carry the mode in their prefix
  if (!/^[sr]k_test_/.test(secretKey)) {
    throw new Error('The Stripe key must be a test mode key');
  }
  // Must match the version the stack itself uses
  return new Stripe(secretKey, { apiVersion: '2024-04-10' });
}

/**
 * Create a test clock. Our code reads the real time, so a scenario that needs
 * time to have passed starts its clock in the past and advances it to the
 * present before calling the API
 * @param daysAgo How far in the past the clock starts
 * @returns The ID of the clock
 */
export async function createTestClock(
  stripe: Stripe,
  name: string,
  daysAgo = 0
): Promise<string> {
  const clock = await stripe.testHelpers.testClocks.create({
    frozen_time: Math.floor(Date.now() / 1000) - daysAgo * DAY,
    name,
  });
  return clock.id;
}

/**
 * Create a customer whose subscriptions follow a test clock. Stripe only binds
 * a customer to a clock when it is created
 * @returns The ID of the customer
 */
export async function createTestClockCustomer(
  stripe: Stripe,
  clockId: string,
  email: string
): Promise<string> {
  const customer = await stripe.customers.create({
    test_clock: clockId,
    email,
  });
  return customer.id;
}

/**
 * Move a test clock forward and wait until Stripe has processed everything
 * that happened in between
 */
export async function advanceTestClock(
  stripe: Stripe,
  clockId: string,
  seconds: number
): Promise<void> {
  const clock = await stripe.testHelpers.testClocks.retrieve(clockId);
  await advanceTestClockTo(stripe, clockId, clock.frozen_time + seconds);
}

/**
 * Move a test clock to a time, in steps: Stripe only advances a clock by two
 * billing intervals at a time
 * @param time Unix time in seconds
 * @param step The longest single advance in seconds, see `clockStep`
 */
export async function advanceTestClockUntil(
  stripe: Stripe,
  clockId: string,
  time: number,
  step: number
): Promise<void> {
  let clock = await stripe.testHelpers.testClocks.retrieve(clockId);
  while (clock.frozen_time < time) {
    await advanceTestClockTo(
      stripe,
      clockId,
      Math.min(time, clock.frozen_time + step)
    );
    clock = await stripe.testHelpers.testClocks.retrieve(clockId);
  }
}

/** Move a test clock to the present, see `advanceTestClockUntil` */
export async function advanceTestClockToNow(
  stripe: Stripe,
  clockId: string,
  step = 365 * DAY
): Promise<void> {
  await advanceTestClockUntil(
    stripe,
    clockId,
    Math.floor(Date.now() / 1000),
    step
  );
}

/** The longest step a clock with a subscription of this period can take */
export function clockStep(period: ContributionPeriod): number {
  // Two months are 59 days at the shortest
  return period === ContributionPeriod.Monthly ? 59 * DAY : 365 * DAY;
}

async function advanceTestClockTo(
  stripe: Stripe,
  clockId: string,
  time: number
): Promise<void> {
  await stripe.testHelpers.testClocks.advance(clockId, { frozen_time: time });
  await waitFor(
    'test clock to finish advancing',
    async () =>
      (await stripe.testHelpers.testClocks.retrieve(clockId)).status === 'ready'
  );
}

/** Delete a test clock along with its customers and their subscriptions */
export async function deleteTestClock(
  stripe: Stripe,
  clockId: string
): Promise<void> {
  await stripe.testHelpers.testClocks.del(clockId);
}

/**
 * Confirm a setup intent with a test payment method, as Stripe Elements would
 * do in the browser
 * @returns The ID of the setup intent
 */
export async function confirmSetupIntent(
  stripe: Stripe,
  clientSecret: string,
  paymentMethod: string
): Promise<string> {
  const [id] = clientSecret.split('_secret_');
  await stripe.setupIntents.confirm(id, { payment_method: paymentMethod });
  return id;
}

/**
 * Confirm a SEPA setup intent with a test bank account and an online mandate
 * @returns The ID of the setup intent
 */
export async function confirmSepaSetupIntent(
  stripe: Stripe,
  clientSecret: string,
  email: string,
  iban = SEPA_IBAN.paid
): Promise<string> {
  const [id] = clientSecret.split('_secret_');
  await stripe.setupIntents.confirm(id, {
    payment_method_data: {
      type: 'sepa_debit',
      sepa_debit: { iban },
      billing_details: { name: 'Test Clock', email },
    },
    mandate_data: {
      customer_acceptance: {
        type: 'online',
        online: { ip_address: '127.0.0.1', user_agent: 'beabee test-utils' },
      },
    },
  });
  return id;
}

/**
 * Write a contact whose Stripe customer follows a test clock
 * @param daysAgo How far in the past the clock starts
 * @param options More of the contact's data, such as a contribution
 */
export async function createClockContact(
  { stripe, client, seed, clockName, onCleanup }: StripeSeedContext,
  daysAgo = 0,
  options: ContactFactoryOptions = {}
): Promise<ClockContact> {
  // Contacts are created side by side, so the time alone would not be unique
  const email = options.email ?? `stripe-clock-${randomUUID()}@example.com`;

  const clockId = await createTestClock(stripe, clockName, daysAgo);
  onCleanup?.(() => deleteTestClock(stripe, clockId));
  const customerId = await createTestClockCustomer(stripe, clockId, email);

  const contact = await seed.contact({
    lastname: 'Clock',
    ...options,
    email,
    paymentAccounts: [
      { provider: PaymentProviderName.Stripe, customerId },
      ...(options.paymentAccounts ?? []),
    ],
  });
  onCleanup?.(() => client.contact.delete(contact.id));

  return { contactId: contact.id, clockId, customerId, email };
}

/**
 * Create a contact who contributes through Stripe. The contribution starts
 * through the API, as the join form starts it, so Stripe holds what the app
 * would create. Stripe's test clock makes the payments since it started
 */
export async function createStripeContributor(
  ctx: StripeSeedContext,
  {
    contact: contactOptions,
    amount,
    period,
    card = 'pm_card_visa',
    iban,
    startedDaysAgo = 0,
    cancelledDaysAgo,
  }: StripeContributorOptions
): Promise<ClockContributor> {
  const { stripe, client, seed } = ctx;
  const contact = await createClockContact(ctx, startedDaysAgo, contactOptions);
  const { contactId, clockId } = contact;

  const flow = await client.contact.contribution.start(contactId, {
    amount,
    period,
    payFee: false,
    prorate: false,
    paymentMethod: iban ? PaymentMethod.StripeSEPA : PaymentMethod.StripeCard,
    completeUrl: client.signup.completeUrl,
  });
  if (!flow.clientSecret) {
    throw new Error('Payment flow has no client secret');
  }
  const contribution = await client.contact.contribution.completeStart(
    contactId,
    iban
      ? await confirmSepaSetupIntent(
          stripe,
          flow.clientSecret,
          contact.email,
          iban
        )
      : await confirmSetupIntent(stripe, flow.clientSecret, card)
  );

  // A SEPA payment stays pending for a while, a card payment succeeds
  await waitFor('the first payment', async () => {
    const { items } = await client.contact.payment.list(contactId);
    return iban
      ? items.length > 0
      : items.some(({ status }) => status === PaymentStatus.Successful);
  });

  const step = clockStep(period);
  if (cancelledDaysAgo !== undefined) {
    const cancelledAt = Math.floor(Date.now() / 1000) - cancelledDaysAgo * DAY;
    await advanceTestClockUntil(stripe, clockId, cancelledAt, step);
    await client.contact.contribution.cancel(contactId);
    // The app dates the cancellation by the real time, not the clock's
    await seed.db
      .getRepository(ContactContribution)
      .update(contactId, { cancelledAt: new Date(cancelledAt * 1000) });
  }
  if (startedDaysAgo) {
    await advanceTestClockToNow(stripe, clockId, step);
  }
  // A SEPA payment settles in real time, after the clock has moved on
  if (cancelledDaysAgo === undefined) {
    await waitFor(
      'the membership to be active',
      async () =>
        (await client.contact.contribution.get(contactId)).membershipStatus ===
        MembershipStatus.Active
    );
  }

  return { ...contact, contribution };
}
