import { ContributionPeriod, PaymentMethod } from '@beabee/beabee-common';

import { describe, expect, it, onTestFinished } from 'vitest';

import { client, useClockCustomer } from '#utils/stripe-contact.ts';
import {
  createTestClock,
  createTestClockCustomer,
  deleteTestClock,
  getCustomer,
  hasStripeKey,
} from '#utils/stripe.ts';

describe.skipIf(!hasStripeKey)(
  'Stripe customer of a contact Stripe does not collect from (needs BEABEE_STRIPE_SECRETKEY)',
  () => {
    it('follows a changed name and email address, and is deleted with the contact', async () => {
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
      await client.contact.contribution.startManual(contact.id, {
        amount: 5,
        period: ContributionPeriod.Monthly,
        payment: { method: PaymentMethod.Manual },
      });

      const newEmail = `stripe-contact-renamed-${Date.now()}@example.com`;
      await client.contact.update(contact.id, {
        email: newEmail,
        firstname: 'Renamed',
        lastname: 'Contact',
      });

      expect(await getCustomer(customerId)).toMatchObject({
        email: newEmail,
        name: 'Renamed Contact',
      });

      await client.contact.delete(contact.id);

      expect(await getCustomer(customerId)).toMatchObject({ deleted: true });
    });
  }
);
