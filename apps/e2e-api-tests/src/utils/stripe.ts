import * as testClock from '@beabee/test-utils/stripe';
import { createStripe } from '@beabee/test-utils/stripe';

import type Stripe from 'stripe';

import type { TokenPaymentMethod } from '#types/index.ts';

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
 * Create a subscription for 5 a month that names a payment flow and pay its
 * first invoice with a confirmation token, as the API does for a start. The
 * metadata key is the one beabee reads the flow from
 * @returns The ID of the subscription
 */
export async function createPaidSubscription(
  customerId: string,
  flowId: string,
  token: string
): Promise<string> {
  const subscription = await stripe().subscriptions.create({
    customer: customerId,
    items: [
      {
        price_data: {
          currency: process.env.BEABEE_CURRENCYCODE ?? 'eur',
          product: process.env.BEABEE_STRIPE_MEMBERSHIPPRODUCTID ?? '',
          recurring: { interval: 'month' },
          unit_amount: 500,
        },
      },
    ],
    payment_behavior: 'default_incomplete',
    payment_settings: {
      payment_method_types: ['card'],
      save_default_payment_method: 'on_subscription',
    },
    metadata: { 'beabee-payment-flow-id': flowId },
    expand: ['latest_invoice.payment_intent'],
  });
  const invoice = subscription.latest_invoice as Stripe.Invoice;
  const paymentIntent = invoice.payment_intent as Stripe.PaymentIntent;
  await stripe().paymentIntents.confirm(paymentIntent.id, {
    confirmation_token: token,
  });
  return subscription.id;
}

/** The IDs of a Stripe customer's subscriptions, whatever their status */
export async function getCustomerSubscriptions(
  customerId: string
): Promise<string[]> {
  const { data } = await stripe().subscriptions.list({
    customer: customerId,
    status: 'all',
  });
  return data.map((subscription) => subscription.id);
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
