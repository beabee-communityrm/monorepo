import * as testClock from '@beabee/test-utils/stripe';
import { createStripe } from '@beabee/test-utils/stripe';

import type Stripe from 'stripe';

const secretKey = process.env.BEABEE_STRIPE_SECRETKEY;

export const hasStripeKey = !!secretKey;

export { DAY, SEPA_IBAN } from '@beabee/test-utils/stripe';

let client: Stripe | undefined;

export function stripe(): Stripe {
  client ||= createStripe(secretKey ?? '');
  return client;
}

export const createTestClock = (daysAgo = 0): Promise<string> =>
  testClock.createTestClock(stripe(), 'beabee e2e test', daysAgo);

export const createTestClockCustomer = (
  clockId: string,
  email: string
): Promise<string> =>
  testClock.createTestClockCustomer(stripe(), clockId, email);

export const advanceTestClock = (
  clockId: string,
  seconds: number
): Promise<void> => testClock.advanceTestClock(stripe(), clockId, seconds);

export const advanceTestClockToNow = (
  clockId: string,
  step?: number
): Promise<void> => testClock.advanceTestClockToNow(stripe(), clockId, step);

export const deleteTestClock = (clockId: string): Promise<void> =>
  testClock.deleteTestClock(stripe(), clockId);

export const confirmSetupIntent = (
  clientSecret: string,
  paymentMethod: string
): Promise<string> =>
  testClock.confirmSetupIntent(stripe(), clientSecret, paymentMethod);

export const confirmSepaSetupIntent = (
  clientSecret: string,
  email: string,
  iban?: string
): Promise<string> =>
  testClock.confirmSepaSetupIntent(stripe(), clientSecret, email, iban);

/**
 * Attach a test payment method to a customer and make it their default,
 * without a setup intent
 * @returns The ID of the attached payment method
 */
export async function attachDefaultPaymentMethod(
  customerId: string,
  paymentMethod: string
): Promise<string> {
  const { id } = await stripe().paymentMethods.attach(paymentMethod, {
    customer: customerId,
  });
  await stripe().customers.update(customerId, {
    invoice_settings: { default_payment_method: id },
  });
  return id;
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

/** A customer as Stripe holds it, a deleted one only has `deleted: true` */
export async function getCustomer(
  customerId: string
): Promise<Stripe.Customer | Stripe.DeletedCustomer> {
  return await stripe().customers.retrieve(customerId);
}

/** Delete a customer, which also cancels their subscriptions */
export async function deleteCustomer(customerId: string): Promise<void> {
  await stripe().customers.del(customerId);
}
