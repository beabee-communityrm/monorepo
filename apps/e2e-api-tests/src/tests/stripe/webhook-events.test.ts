import { ContributionPeriod, PaymentStatus } from '@beabee/beabee-common';

import { describe, expect, it } from 'vitest';

import { query } from '#utils/db.ts';
import {
  createContributor,
  getContribution,
  waitForPayments,
} from '#utils/stripe-contact.ts';
import { deliverWebhookEvent } from '#utils/stripe-webhook.ts';
import {
  DAY,
  advanceTestClock,
  hasStripeKey,
  listInvoiceEvents,
} from '#utils/stripe.ts';
import { waitFor } from '#utils/wait.ts';

describe.skipIf(!hasStripeKey)(
  'Stripe webhook events out of order (needs BEABEE_STRIPE_SECRETKEY)',
  () => {
    it('records a first payment whose events arrive in reverse order', async () => {
      const start = Date.now();
      const { contactId, contribution } = await createContributor(
        5,
        ContributionPeriod.Monthly
      );
      const [payment] = await waitForPayments(contactId, [
        PaymentStatus.Successful,
      ]);
      const events = await waitFor('the events of the invoice', async () => {
        const found = await listInvoiceEvents(payment.id, start);
        return found.some((event) => event.type === 'invoice.paid')
          ? found
          : undefined;
      });

      await query('DELETE FROM payment WHERE id = $1', [payment.id]);
      for (const event of events.toReversed()) {
        await deliverWebhookEvent(event);
      }

      await waitForPayments(contactId, [PaymentStatus.Successful]);
      expect((await getContribution(contactId)).membershipExpiryDate).toEqual(
        contribution.membershipExpiryDate
      );
    });

    it('extends the membership when a renewal is reported as paid before its invoice is known, or twice', async () => {
      const start = Date.now();
      const { contactId, clockId, contribution } = await createContributor(
        5,
        ContributionPeriod.Monthly
      );
      await advanceTestClock(clockId, 32 * DAY);
      const [, payment] = await waitForPayments(contactId, [
        PaymentStatus.Successful,
        PaymentStatus.Successful,
      ]);
      const renewed = await waitFor('the membership to extend', async () => {
        const current = await getContribution(contactId);
        return current.membershipExpiryDate! >
          contribution.membershipExpiryDate!
          ? current
          : undefined;
      });
      const events = await listInvoiceEvents(payment.id, start);
      const paid = events.filter((event) => event.type === 'invoice.paid');
      expect(paid).toHaveLength(1);

      // As if none of the renewal's events had arrived
      await query('DELETE FROM payment WHERE id = $1', [payment.id]);
      await query(
        `DELETE FROM activity_event WHERE "targetId" = $1 AND metadata ->> 'paymentId' = $2`,
        [contactId, payment.id]
      );
      await query(
        `UPDATE contact_role SET "dateExpires" = $1 WHERE "contactId" = $2 AND type = 'member'`,
        [contribution.membershipExpiryDate, contactId]
      );

      await deliverWebhookEvent(paid[0]);
      expect((await getContribution(contactId)).membershipExpiryDate).toEqual(
        renewed.membershipExpiryDate
      );

      for (const event of events.filter((event) => event !== paid[0])) {
        await deliverWebhookEvent(event);
      }
      await deliverWebhookEvent(paid[0]);

      await waitForPayments(contactId, [
        PaymentStatus.Successful,
        PaymentStatus.Successful,
      ]);
      expect((await getContribution(contactId)).membershipExpiryDate).toEqual(
        renewed.membershipExpiryDate
      );
    });
  }
);
