import {
  type ContactContributionData,
  ContributionPeriod,
  type GetPaymentData,
  type PaymentFlowResult,
  PaymentMethod,
  PaymentStatus,
  type Serial,
} from '@beabee/beabee-common';
import { BeabeeClient, ContactContributionClient } from '@beabee/client';
import {
  ContactContribution,
  ContactPaymentAccount,
  PaymentProviderName,
} from '@beabee/test-utils/database';
import { superadmin } from '@beabee/test-utils/personas';
import type { ContactFactoryOptions } from '@beabee/test-utils/seed';
import { api } from '@beabee/test-utils/test-data';

import { randomUUID } from 'crypto';
import { onTestFinished } from 'vitest';

import type {
  ClockContact,
  ClockContributor,
  ContributionForm,
  ContributionRow,
} from '#types/index.ts';

import { db, seed } from './database.ts';
import {
  advanceTestClockToNow,
  confirmSepaSetupIntent,
  confirmSetupIntent,
  createTestClock,
  createTestClockCustomer,
  deleteTestClock,
} from './stripe.ts';
import { waitFor } from './wait.ts';

export const apiHost = process.env.BEABEE_AUDIENCE ?? api.host;

/** A client with the admin API key, which may act on any contact */
export const client = new BeabeeClient({
  host: apiHost,
  path: api.path,
  token: superadmin.apiKey,
});

const completeUrl = client.signup.completeUrl;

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
  // Files run side by side, so the time alone would not be unique
  const email = `stripe-clock-${randomUUID()}@example.com`;

  const clockId = await createTestClock(daysAgo);
  onTestFinished(() => deleteTestClock(clockId));
  const customerId = await createTestClockCustomer(clockId, email);

  const contact = await seed.contact({
    ...options,
    email,
    lastname: 'Clock',
    paymentAccounts: [
      { provider: PaymentProviderName.Stripe, customerId },
      ...(options.paymentAccounts ?? []),
    ],
  });
  onTestFinished(() => client.contact.delete(contact.id));

  return { contactId: contact.id, clockId, customerId, email };
}

async function startFlow(
  path: string,
  body: object,
  paymentMethod = PaymentMethod.StripeCard
): Promise<string> {
  const { data: flow } =
    await client.contact.contribution.fetch.post<PaymentFlowResult>(path, {
      ...body,
      paymentMethod,
      completeUrl,
    });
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
  return await startFlow(
    `/${contactId}/contribution`,
    { payFee: false, prorate: false, ...form },
    paymentMethod
  );
}

export async function completeContribution(
  contactId: string,
  paymentFlowId: string
): Promise<ContactContributionData> {
  const { data } = await client.contact.contribution.fetch.post<
    Serial<ContactContributionData>
  >(`/${contactId}/contribution/complete`, { paymentFlowId });
  return ContactContributionClient.deserialize(data);
}

export async function updateContribution(
  contactId: string,
  form: ContributionForm
): Promise<ContactContributionData> {
  const { data } = await client.contact.contribution.fetch.patch<
    Serial<ContactContributionData>
  >(`/${contactId}/contribution`, { payFee: false, prorate: false, ...form });
  return ContactContributionClient.deserialize(data);
}

export async function getContribution(
  contactId: string
): Promise<ContactContributionData> {
  const { data } = await client.contact.contribution.fetch.get<
    Serial<ContactContributionData>
  >(`/${contactId}/contribution`);
  return ContactContributionClient.deserialize(data);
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
  return await startFlow(`/${contactId}/payment`, { amount, payFee });
}

export async function completePayment(
  contactId: string,
  paymentFlowId: string
): Promise<void> {
  await client.contact.payment.fetch.post(`/${contactId}/payment/complete`, {
    paymentFlowId,
  });
}

/**
 * Start replacing the saved payment method with another card
 * @returns The setup intent's client secret
 */
export async function startPaymentMethodUpdate(
  contactId: string
): Promise<string> {
  const { data: flow } =
    await client.contact.paymentMethod.fetch.put<PaymentFlowResult>(
      `/${contactId}/payment-method`,
      { completeUrl }
    );
  if (!flow.clientSecret) {
    throw new Error('Payment flow has no client secret');
  }
  return flow.clientSecret;
}

export async function completePaymentMethodUpdate(
  contactId: string,
  paymentFlowId: string
): Promise<ContactContributionData> {
  const { data } = await client.contact.paymentMethod.fetch.post<
    Serial<ContactContributionData>
  >(`/${contactId}/payment-method/complete`, { paymentFlowId });
  return ContactContributionClient.deserialize(data);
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
  const contact = await createClockContact(daysAgo);
  const contribution = await completeContribution(
    contact.contactId,
    await confirmSetupIntent(
      await startContribution(contact.contactId, { amount, period }),
      'pm_card_visa'
    )
  );
  await waitForPayments(contact.contactId, [PaymentStatus.Successful]);

  if (daysAgo) {
    await advanceTestClockToNow(contact.clockId);
  }

  return { ...contact, contribution };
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
