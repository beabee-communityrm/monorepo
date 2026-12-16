import { ContributionPeriod, PaymentMethod } from '@beabee/beabee-common';
import { waitFor } from '@beabee/test-utils';
import {
  Contact,
  ContactPaymentAccount,
  PaymentProviderName,
} from '@beabee/test-utils/database';
import type { ContactFactoryOptions } from '@beabee/test-utils/seed';

import { describe, expect, it, onTestFinished } from 'vitest';

import { db, seed } from '#utils/database.ts';
import { client } from '#utils/stripe-contact.ts';
import {
  createTestClock,
  createTestClockCustomer,
  deleteCustomer,
  deleteTestClock,
  getCustomer,
  hasStripeKey,
} from '#utils/stripe.ts';

/**
 * Create a contact with a Stripe customer and no contribution unless given.
 * The scenario deletes the contact itself
 */
async function createContactWithCustomer(options: ContactFactoryOptions = {}) {
  const email = `stripe-contact-${Date.now()}@example.com`;
  const clockId = await createTestClock();
  onTestFinished(() => deleteTestClock(clockId));
  const customerId = await createTestClockCustomer(clockId, email);

  const contact = await seed.contact({
    ...options,
    email,
    paymentAccounts: [
      { provider: PaymentProviderName.Stripe, customerId },
      ...(options.paymentAccounts ?? []),
    ],
  });

  return { contactId: contact.id, customerId };
}

describe.skipIf(!hasStripeKey)(
  'Stripe customer of a contact Stripe does not collect from (needs BEABEE_STRIPE_SECRETKEY)',
  () => {
    it('follows a changed name and email address, and is deleted with the contact', async () => {
      const { contactId, customerId } = await createContactWithCustomer({
        contribution: {
          provider: PaymentProviderName.Manual,
          period: ContributionPeriod.Monthly,
          monthlyAmount: 5,
          payFee: false,
        },
        paymentAccounts: [
          {
            provider: PaymentProviderName.Manual,
            method: PaymentMethod.Manual,
          },
        ],
      });

      const newEmail = `stripe-contact-renamed-${Date.now()}@example.com`;
      await client.contact.update(contactId, {
        email: newEmail,
        firstname: 'Renamed',
        lastname: 'Contact',
      });

      expect(await getCustomer(customerId)).toMatchObject({
        email: newEmail,
        name: 'Renamed Contact',
      });

      await client.contact.delete(contactId);

      expect(await getCustomer(customerId)).toMatchObject({ deleted: true });
    });

    it('deletes a contact whose customer is already deleted at Stripe', async () => {
      const { contactId, customerId } = await createContactWithCustomer();

      await deleteCustomer(customerId);

      // Stripe reports the deletion and the account goes. Put it back, which
      // is what a missed event leaves behind
      await waitFor(
        'the account to go',
        async () =>
          !(await db
            .getRepository(ContactPaymentAccount)
            .existsBy({ contactId }))
      );
      await db
        .getRepository(ContactPaymentAccount)
        .save({ contactId, provider: PaymentProviderName.Stripe, customerId });

      await client.contact.delete(contactId);

      expect(await db.getRepository(Contact).existsBy({ id: contactId })).toBe(
        false
      );
    });
  }
);
