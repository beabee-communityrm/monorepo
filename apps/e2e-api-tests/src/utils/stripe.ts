import Stripe from 'stripe';

import type { TokenPaymentMethod } from '#types/index.ts';

import { waitFor } from './wait.ts';

const secretKey = process.env.BEABEE_STRIPE_SECRETKEY;

export const hasStripeKey = !!secretKey;

export const DAY = 24 * 60 * 60;

let client: Stripe | undefined;

function stripe(): Stripe {
  // Secret and restricted keys both carry the mode in their prefix
  if (!secretKey || !/^[sr]k_test_/.test(secretKey)) {
    throw new Error('BEABEE_STRIPE_SECRETKEY must be a test mode key');
  }
  // Must match the version the stack itself uses
  client ||= new Stripe(secretKey, { apiVersion: '2024-04-10' });
  return client;
}

/**
 * Create a test clock. Our code reads the real time, so a scenario that needs
 * time to have passed starts its clock in the past and advances it to the
 * present before calling the API
 * @param daysAgo How far in the past the clock starts
 * @returns The ID of the clock
 */
export async function createTestClock(daysAgo = 0): Promise<string> {
  const clock = await stripe().testHelpers.testClocks.create({
    frozen_time: Math.floor(Date.now() / 1000) - daysAgo * DAY,
    name: 'beabee e2e test',
  });
  return clock.id;
}

/**
 * Create a customer whose subscriptions follow a test clock. Stripe only binds
 * a customer to a clock when it is created
 * @returns The ID of the customer
 */
export async function createTestClockCustomer(
  clockId: string,
  email: string
): Promise<string> {
  const customer = await stripe().customers.create({
    test_clock: clockId,
    email,
    metadata: { beabee: 'e2e-test' },
  });
  return customer.id;
}

/**
 * Move a test clock forward and wait until Stripe has processed everything
 * that happened in between
 */
export async function advanceTestClock(
  clockId: string,
  seconds: number
): Promise<void> {
  const clock = await stripe().testHelpers.testClocks.retrieve(clockId);
  await advanceTestClockTo(clockId, clock.frozen_time + seconds);
}

/**
 * Move a test clock to the present. Stripe only advances a clock by two
 * billing intervals at a time, so a clock with a monthly subscription takes
 * several steps
 * @param step The longest single advance in seconds
 */
export async function advanceTestClockToNow(
  clockId: string,
  step = 365 * DAY
): Promise<void> {
  const now = Math.floor(Date.now() / 1000);
  let clock = await stripe().testHelpers.testClocks.retrieve(clockId);
  while (clock.frozen_time < now) {
    await advanceTestClockTo(clockId, Math.min(now, clock.frozen_time + step));
    clock = await stripe().testHelpers.testClocks.retrieve(clockId);
  }
}

async function advanceTestClockTo(clockId: string, time: number) {
  await stripe().testHelpers.testClocks.advance(clockId, { frozen_time: time });
  await waitFor(
    'test clock to finish advancing',
    async () =>
      (await stripe().testHelpers.testClocks.retrieve(clockId)).status ===
      'ready'
  );
}

/** Delete a test clock along with its customers and their subscriptions */
export async function deleteTestClock(clockId: string): Promise<void> {
  await stripe().testHelpers.testClocks.del(clockId);
}

/**
 * Confirm a setup intent with a test payment method, as Stripe Elements would
 * do in the browser
 * @returns The ID of the setup intent
 */
export async function confirmSetupIntent(
  clientSecret: string,
  paymentMethod: string
): Promise<string> {
  const [id] = clientSecret.split('_secret_');
  await stripe().setupIntents.confirm(id, { payment_method: paymentMethod });
  return id;
}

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

/**
 * Confirm a SEPA setup intent with a test bank account and an online mandate
 * @returns The ID of the setup intent
 */
export async function confirmSepaSetupIntent(
  clientSecret: string,
  email: string,
  iban = SEPA_IBAN.paid
): Promise<string> {
  const [id] = clientSecret.split('_secret_');
  await stripe().setupIntents.confirm(id, {
    payment_method_data: {
      type: 'sepa_debit',
      sepa_debit: { iban },
      billing_details: { name: 'Test Clock', email },
    },
    mandate_data: {
      customer_acceptance: {
        type: 'online',
        online: { ip_address: '127.0.0.1', user_agent: 'beabee e2e test' },
      },
    },
  });
  return id;
}

/**
 * Create a confirmation token, as Stripe Elements would do in the browser
 * @param paymentMethod A test payment method, or the details of one
 * @param params What to create the token with besides the defaults
 * @param saves Whether the token is for a payment that saves its payment
 * method
 * @returns The ID of the token
 */
export async function createConfirmationToken(
  paymentMethod: string | TokenPaymentMethod,
  params: Stripe.TestHelpers.ConfirmationTokenCreateParams = {},
  saves = true
): Promise<string> {
  const returnUrl = process.env.BEABEE_AUDIENCE;
  const token = await stripe().testHelpers.confirmationTokens.create({
    ...(typeof paymentMethod === 'string'
      ? { payment_method: paymentMethod }
      : {
          // The SDK's type leaves out the card that Stripe takes here
          payment_method_data:
            paymentMethod as Stripe.TestHelpers.ConfirmationTokenCreateParams.PaymentMethodData,
        }),
    ...(saves && { setup_future_usage: 'off_session' as const }),
    ...(returnUrl && { return_url: returnUrl }),
    ...params,
  });
  return token.id;
}

/**
 * Use a confirmation token up outside of beabee, on a setup intent without
 * a customer
 */
export async function useConfirmationToken(token: string): Promise<void> {
  await stripe().setupIntents.create({
    confirm: true,
    confirmation_token: token,
    payment_method_types: ['card'],
  });
}

/** The ID of the Stripe customer a payment method is attached to, if any */
export async function getPaymentMethodCustomer(
  paymentMethodId: string
): Promise<string | null> {
  const paymentMethod = await stripe().paymentMethods.retrieve(paymentMethodId);
  return typeof paymentMethod.customer === 'string'
    ? paymentMethod.customer
    : (paymentMethod.customer?.id ?? null);
}

/** The IDs of the payment methods attached to a Stripe customer */
export async function getCustomerPaymentMethods(
  customerId: string
): Promise<string[]> {
  const { data } = await stripe().customers.listPaymentMethods(customerId);
  return data.map((paymentMethod) => paymentMethod.id);
}

/** The ID of the payment method a setup intent created */
export async function getSetupIntentPaymentMethod(
  setupIntentId: string
): Promise<string> {
  const setupIntent = await stripe().setupIntents.retrieve(setupIntentId);
  if (typeof setupIntent.payment_method !== 'string') {
    throw new Error('Setup intent has no payment method');
  }
  return setupIntent.payment_method;
}

/** The ID of the payment method a subscription itself charges, if any */
export async function getSubscriptionPaymentMethod(
  subscriptionId: string
): Promise<string | null> {
  const subscription = await stripe().subscriptions.retrieve(subscriptionId);
  const paymentMethod = subscription.default_payment_method;
  return typeof paymentMethod === 'string'
    ? paymentMethod
    : (paymentMethod?.id ?? null);
}

/** The city of a Stripe customer's address, if they have one */
export async function getCustomerCity(
  customerId: string
): Promise<string | null> {
  const customer = await stripe().customers.retrieve(customerId);
  return customer.deleted ? null : (customer.address?.city ?? null);
}

export async function getSubscriptionStatus(
  subscriptionId: string
): Promise<Stripe.Subscription.Status> {
  return (await stripe().subscriptions.retrieve(subscriptionId)).status;
}

/**
 * The events Stripe created for an invoice, oldest first
 * @param since When the test started, in milliseconds
 */
export async function listInvoiceEvents(
  invoiceId: string,
  since: number
): Promise<Stripe.Event[]> {
  const events: Stripe.Event[] = [];
  for await (const event of stripe().events.list({
    type: 'invoice.*',
    created: { gte: Math.floor(since / 1000) },
    limit: 100,
  })) {
    if ('id' in event.data.object && event.data.object.id === invoiceId) {
      events.unshift(event);
    }
  }
  return events;
}

/** Delete a customer, which also cancels their subscriptions */
export async function deleteCustomer(customerId: string): Promise<void> {
  await stripe().customers.del(customerId);
}
