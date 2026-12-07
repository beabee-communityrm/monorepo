import { ContributionPeriod, PaymentMethod } from '@beabee/beabee-common';

import { describe, expect, it, onTestFinished } from 'vitest';

import { query } from '#utils/db.ts';
import { client, useClockCustomer } from '#utils/stripe-contact.ts';
import {
  createTestClock,
  createTestClockCustomer,
  deleteCustomer,
  deleteTestClock,
  getCustomer,
  hasStripeKey,
} from '#utils/stripe.ts';
import { waitFor } from '#utils/wait.ts';

/**
 * Create a contact with a Stripe customer and no contribution. The scenario
 * deletes the contact itself
 */
async function createContactWithCustomer() {
  const email = `stripe-contact-${Date.now()}@example.com`;
  const clockId = await createTestClock();
  onTestFinished(() => deleteTestClock(clockId));
  const customerId = await createTestClockCustomer(clockId, email);

  const contact = await client.contact.create({
    email,
    firstname: 'Test',
    lastname: 'Contact',
  });
  await useClockCustomer(contact.id, customerId);

  return { contactId: contact.id, customerId };
}

describe.skipIf(!hasStripeKey)(
  'Stripe customer of a contact Stripe does not collect from (needs BEABEE_STRIPE_SECRETKEY)',
  () => {
    it('follows a changed name and email address, and is deleted with the contact', async () => {
      const { contactId, customerId } = await createContactWithCustomer();
      await client.contact.contribution.startManual(contactId, {
        amount: 5,
        period: ContributionPeriod.Monthly,
        payment: { method: PaymentMethod.Manual },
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
      await waitFor('the account to go', async () => {
        const accounts = await query(
          `SELECT 1 FROM contact_payment_account WHERE "contactId" = $1`,
          [contactId]
        );
        return accounts.length === 0;
      });
      await useClockCustomer(contactId, customerId);

      await client.contact.delete(contactId);

      expect(
        await query(`SELECT 1 FROM contact WHERE id = $1`, [contactId])
      ).toEqual([]);
    });
  }
);
