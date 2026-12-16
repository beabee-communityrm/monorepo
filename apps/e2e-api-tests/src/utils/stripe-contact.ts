import {
  type ContactContributionData,
  ContributionPeriod,
  type GetPaymentData,
  type PaymentFlowParamsV2Stripe,
  type PaymentFlowResult,
  PaymentMethod,
  PaymentStatus,
} from '@beabee/beabee-common';
import { BeabeeClient } from '@beabee/client';
import { waitFor } from '@beabee/test-utils';
import {
  ContactContribution,
  ContactPaymentAccount,
  PaymentProviderName,
} from '@beabee/test-utils/database';
import { superadmin } from '@beabee/test-utils/personas';
import type { ContactFactoryOptions } from '@beabee/test-utils/seed';
import {
  type StripeSeedContext,
  createClockContact as createClockContactWith,
  createStripeContributor,
} from '@beabee/test-utils/stripe';
import { api } from '@beabee/test-utils/test-data';

import { onTestFinished } from 'vitest';

import type {
  ClockContact,
  ClockContributor,
  ContributionForm,
  ContributionRow,
} from '#types/index.ts';

import { db, seed } from './database.ts';
import {
  attachDefaultPaymentMethod,
  confirmSepaSetupIntent,
  confirmSetupIntent,
  stripe,
} from './stripe.ts';

export const apiHost = process.env.BEABEE_AUDIENCE ?? api.host;

/** A client with the admin API key, which may act on any contact */
export const client = new BeabeeClient({
  host: apiHost,
  path: api.path,
  token: superadmin.apiKey,
});

const completeUrl = client.signup.completeUrl;

/** The Stripe factories, removing what they create when the test finishes */
const stripeContext = (): StripeSeedContext => ({
  stripe: stripe(),
  client,
  seed,
  clockName: 'beabee e2e test',
  onCleanup: onTestFinished,
});

/**
 * Create a contact whose Stripe customer follows a test clock. Both are
 * removed when the test finishes
 * @param daysAgo How far in the past the clock starts
 * @param options More of the contact's data, such as a contribution
 */
export async function createClockContact(
  daysAgo = 0,
  options: ContactFactoryOptions = {}
): Promise<ClockContact> {
  return await createClockContactWith(stripeContext(), daysAgo, options);
}

/**
 * Save a card for a contact without a payment flow: on the customer, on the
 * subscription if there is one, and on the account. Only a browser can finish
 * the setup of a card that asks for authentication, so the flow can't save it
 */
export async function saveCard(
  contactId: string,
  customerId: string,
  paymentMethod: string
): Promise<void> {
  const mandateId = await attachDefaultPaymentMethod(customerId, paymentMethod);
  const { subscriptionId } = await db
    .getRepository(ContactContribution)
    .findOneByOrFail({ contactId });
  if (subscriptionId) {
    await stripe().subscriptions.update(subscriptionId, {
      default_payment_method: mandateId,
    });
  }
  await db
    .getRepository(ContactPaymentAccount)
    .update(
      { contactId, provider: PaymentProviderName.Stripe },
      { method: PaymentMethod.StripeCard, mandateId }
    );
}

function clientSecretOf(flow: PaymentFlowResult): string {
  if (!flow.clientSecret) {
    throw new Error('Payment flow has no client secret');
  }
  return flow.clientSecret;
}

/**
 * Start the setup of a contribution, paid by card unless stated otherwise
 * @returns The setup intent's client secret
 */
export async function startContribution(
  contactId: string,
  form: ContributionForm,
  paymentMethod = PaymentMethod.StripeCard
): Promise<string> {
  return clientSecretOf(
    await client.contact.contribution.start(contactId, {
      payFee: false,
      prorate: false,
      ...form,
      paymentMethod,
      completeUrl,
    })
  );
}

export async function completeContribution(
  contactId: string,
  paymentFlowId: string
): Promise<ContactContributionData> {
  return await client.contact.contribution.completeStart(
    contactId,
    paymentFlowId
  );
}

export async function updateContribution(
  contactId: string,
  form: ContributionForm
): Promise<ContactContributionData> {
  return await client.contact.contribution.update(contactId, {
    payFee: false,
    prorate: false,
    ...form,
  });
}

export async function getContribution(
  contactId: string
): Promise<ContactContributionData> {
  return await client.contact.contribution.get(contactId);
}

/**
 * Start a one-time card payment
 * @returns The setup intent's client secret
 */
export async function startPayment(
  contactId: string,
  amount: number,
  payFee = false
): Promise<string> {
  return clientSecretOf(
    await client.contact.payment.create(contactId, {
      amount,
      payFee,
      paymentMethod: PaymentMethod.StripeCard,
      completeUrl,
    })
  );
}

export async function completePayment(
  contactId: string,
  paymentFlowId: string
): Promise<void> {
  await client.contact.payment.complete(contactId, paymentFlowId);
}

/**
 * Take a one-time payment with a payment object that carries a confirmation
 * token
 * @param token The ID of the confirmation token
 * @param method The payment method the payment object names
 */
export async function createPaymentWithToken(
  contactId: string,
  amount: number,
  token: string,
  method: PaymentFlowParamsV2Stripe['method'] = PaymentMethod.StripeCard
): Promise<void> {
  await client.contact.payment.create(contactId, {
    amount,
    payFee: false,
    payment: { method, token },
  });
}

/**
 * Start replacing the saved payment method with another card
 * @returns The setup intent's client secret
 */
export async function startPaymentMethodUpdate(
  contactId: string
): Promise<string> {
  return clientSecretOf(
    await client.contact.paymentMethod.update(contactId, completeUrl)
  );
}

export async function completePaymentMethodUpdate(
  contactId: string,
  paymentFlowId: string
): Promise<ContactContributionData> {
  return await client.contact.paymentMethod.completeUpdate(
    contactId,
    paymentFlowId
  );
}

function contributionOf(
  flow: PaymentFlowResult | ContactContributionData
): ContactContributionData {
  if (!('type' in flow)) {
    throw new Error('Payment flow was answered with a redirect');
  }
  return flow;
}

/**
 * Start a card contribution with a payment object that carries a
 * confirmation token
 * @param token The ID of the confirmation token
 * @param method The payment method the payment object names
 */
export async function startContributionWithToken(
  contactId: string,
  { amount, period, payFee = false }: ContributionForm,
  token: string,
  method: PaymentFlowParamsV2Stripe['method'] = PaymentMethod.StripeCard
): Promise<ContactContributionData> {
  return contributionOf(
    await client.contact.contribution.start(contactId, {
      amount,
      period,
      payFee,
      payment: { method, token },
    })
  );
}

/**
 * Replace the saved payment method with the card of a confirmation token
 * @param token The ID of the confirmation token
 */
export async function updatePaymentMethodWithToken(
  contactId: string,
  token: string
): Promise<ContactContributionData> {
  return contributionOf(
    await client.contact.paymentMethod.update(contactId, {
      payment: { method: PaymentMethod.StripeCard, token },
    })
  );
}

/**
 * The contribution state the API doesn't expose, along with the contact's
 * Stripe account
 */
export async function getContributionRow(
  contactId: string
): Promise<ContributionRow> {
  const contribution = await db
    .getRepository(ContactContribution)
    .findOneByOrFail({ contactId });
  const account = await db
    .getRepository(ContactPaymentAccount)
    .findOneBy({ contactId, provider: PaymentProviderName.Stripe });
  return Object.assign(contribution, {
    method: account?.method ?? null,
    customerId: account?.customerId ?? null,
    mandateId: account?.mandateId ?? null,
  });
}

/** Wait until the contact's payments, oldest first, have the given statuses */
export async function waitForPayments(
  contactId: string,
  statuses: PaymentStatus[]
): Promise<GetPaymentData[]> {
  return await waitFor(`payments to be ${statuses.join(', ')}`, async () => {
    const { items } = await client.contact.payment.list(contactId);
    items.sort((a, b) => +a.chargeDate - +b.chargeDate);
    return items.length === statuses.length &&
      items.every((payment, i) => payment.status === statuses[i])
      ? items
      : undefined;
  });
}

/**
 * Create a contact who contributes with a card and whose first payment has
 * been recorded
 * @param daysAgo How long ago the contribution started
 */
export async function createContributor(
  amount: number,
  period: ContributionPeriod,
  daysAgo = 0
): Promise<ClockContributor> {
  return await createStripeContributor(stripeContext(), {
    amount,
    period,
    startedDaysAgo: daysAgo,
  });
}

/**
 * Create a contact who contributes monthly by SEPA Direct Debit. The first
 * payment is still pending when this returns
 * @param iban The test bank account, which decides how the payments go
 */
export async function createDirectDebitContributor(
  iban: string
): Promise<ClockContributor> {
  const contact = await createClockContact();
  const contribution = await completeContribution(
    contact.contactId,
    await confirmSepaSetupIntent(
      await startContribution(
        contact.contactId,
        { amount: 5, period: ContributionPeriod.Monthly },
        PaymentMethod.StripeSEPA
      ),
      contact.email,
      iban
    )
  );
  return { ...contact, contribution };
}

/** Replace the bank account of a direct debit contribution */
export async function replaceBankAccount(
  { contactId, email }: ClockContributor,
  iban: string
): Promise<void> {
  await completePaymentMethodUpdate(
    contactId,
    await confirmSepaSetupIntent(
      await startPaymentMethodUpdate(contactId),
      email,
      iban
    )
  );
}
