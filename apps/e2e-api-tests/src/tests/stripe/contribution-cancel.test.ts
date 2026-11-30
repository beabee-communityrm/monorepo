import {
  ActivityEventType,
  ApiErrorCode,
  ContributionPeriod,
  ContributionType,
  MembershipStatus,
  PaymentMethod,
  PaymentStatus,
} from '@beabee/beabee-common';

import { describe, expect, it, onTestFinished } from 'vitest';

import { query } from '#utils/db.ts';
import {
  client,
  completeContribution,
  completePaymentMethodUpdate,
  createContributor,
  getContribution,
  getContributionRow,
  startContribution,
  startPaymentMethodUpdate,
  updateContribution,
  waitForPayments,
} from '#utils/stripe-contact.ts';
import {
  DAY,
  advanceTestClock,
  confirmSetupIntent,
  deleteCustomer,
  getPaymentMethodCustomer,
  getSubscriptionStatus,
  hasStripeKey,
} from '#utils/stripe.ts';
import { waitFor } from '#utils/wait.ts';

describe.skipIf(!hasStripeKey)(
  'Stripe contribution ending (needs BEABEE_STRIPE_SECRETKEY)',
  () => {
    it('cancels a contribution, and a restart is not charged until the paid month ends', async () => {
      const { contactId, clockId, customerId, contribution } =
        await createContributor(5, ContributionPeriod.Monthly);
      const { mandateId, subscriptionId } = await getContributionRow(contactId);

      await client.contact.contribution.cancel(contactId);

      // The membership runs out, the card and the subscription are gone
      const cancelled = await getContribution(contactId);
      expect(cancelled).toMatchObject({
        type: ContributionType.Automatic,
        amount: 5,
        membershipStatus: MembershipStatus.Expiring,
        membershipExpiryDate: contribution.membershipExpiryDate,
        cancellationDate: expect.any(Date),
      });
      expect(cancelled.paymentSource).toBeUndefined();
      expect(cancelled.renewalDate).toBeUndefined();
      expect(await getContributionRow(contactId)).toMatchObject({
        method: PaymentMethod.StripeCard,
        customerId,
        mandateId: null,
        subscriptionId: null,
      });
      expect(await getPaymentMethodCustomer(mandateId!)).toBeNull();
      expect(await getSubscriptionStatus(subscriptionId!)).toBe('canceled');

      // Without a card the amount can't be changed
      await expect(
        updateContribution(contactId, {
          amount: 8,
          period: ContributionPeriod.Monthly,
        })
      ).rejects.toMatchObject({
        code: ApiErrorCode.CANT_UPDATE_CONTRIBUTION,
      });

      const restarted = await completeContribution(
        contactId,
        await confirmSetupIntent(
          await startContribution(contactId, {
            amount: 7,
            period: ContributionPeriod.Monthly,
          }),
          'pm_card_visa'
        )
      );

      expect(restarted).toMatchObject({
        amount: 7,
        membershipStatus: MembershipStatus.Active,
        membershipExpiryDate: contribution.membershipExpiryDate,
      });
      expect(restarted.cancellationDate).toBeUndefined();
      await waitForPayments(contactId, [PaymentStatus.Successful]);

      await advanceTestClock(clockId, 32 * DAY);

      const payments = await waitForPayments(contactId, [
        PaymentStatus.Successful,
        PaymentStatus.Successful,
      ]);
      expect(payments.map((payment) => payment.amount)).toEqual([5, 7]);
    });

    it('records a failed renewal and leaves the membership to run out', async () => {
      const { contactId, clockId, contribution } = await createContributor(
        5,
        ContributionPeriod.Monthly
      );

      // Replace the card with one that can be saved but declines every charge
      await completePaymentMethodUpdate(
        contactId,
        await confirmSetupIntent(
          await startPaymentMethodUpdate(contactId),
          'pm_card_chargeCustomerFail'
        )
      );

      await advanceTestClock(clockId, 32 * DAY);

      await waitForPayments(contactId, [
        PaymentStatus.Successful,
        PaymentStatus.Pending,
      ]);
      await waitFor('the failed payment event', async () => {
        const { items } = await client.contact.listActivity(contactId);
        return items.some(
          (event) => event.eventType === ActivityEventType.ContactPaymentFailed
        );
      });

      const current = await getContribution(contactId);
      expect(current.membershipExpiryDate).toEqual(
        contribution.membershipExpiryDate
      );
      expect(current.cancellationDate).toBeUndefined();
      expect(
        (await getContributionRow(contactId)).subscriptionId
      ).not.toBeNull();
    });

    it('ends the contribution of a Stripe customer that was deleted', async () => {
      const { contactId, customerId, contribution } = await createContributor(
        5,
        ContributionPeriod.Monthly
      );

      // The webhook handlers for the deleted customer and its cancelled
      // subscription run side by side, and the cancellation can write the
      // customer ID back. Deleting the contact fails while it is there
      onTestFinished(async () => {
        await query(
          'UPDATE contact_contribution SET "customerId" = NULL WHERE "contactId" = $1',
          [contactId]
        );
      });

      await deleteCustomer(customerId);

      // Stripe cancels the customer's subscription as well, which ends the
      // contribution like any other cancellation
      const row = await waitFor('the contribution to end', async () => {
        const current = await getContributionRow(contactId);
        return current.cancelledAt ? current : undefined;
      });
      expect(row).toMatchObject({ mandateId: null, subscriptionId: null });

      const current = await getContribution(contactId);
      expect(current).toMatchObject({
        type: ContributionType.Automatic,
        amount: 5,
        membershipStatus: MembershipStatus.Expiring,
        membershipExpiryDate: contribution.membershipExpiryDate,
      });
      expect(current.paymentSource).toBeUndefined();
    });
  }
);
