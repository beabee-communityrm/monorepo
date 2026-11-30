import {
  ApiErrorCode,
  ContributionPeriod,
  PaymentStatus,
  PaymentType,
} from '@beabee/beabee-common';

import { describe, expect, it } from 'vitest';

import {
  completePaymentMethodUpdate,
  createClockContact,
  createContributor,
  getContribution,
  getContributionRow,
  startPaymentMethodUpdate,
  updateContribution,
  waitForPayments,
} from '#utils/stripe-contact.ts';
import {
  DAY,
  advanceTestClock,
  advanceTestClockToNow,
  confirmSetupIntent,
  hasStripeKey,
} from '#utils/stripe.ts';
import { waitFor } from '#utils/wait.ts';

describe.skipIf(!hasStripeKey)(
  'Stripe contribution update (needs BEABEE_STRIPE_SECRETKEY)',
  () => {
    describe('of an annual contribution with five whole months left', () => {
      it('charges a prorated increase at once and schedules a decrease', async () => {
        const { contactId, contribution } = await createContributor(
          120,
          ContributionPeriod.Annually,
          200
        );

        const increased = await updateContribution(contactId, {
          amount: 240,
          period: ContributionPeriod.Annually,
          prorate: true,
        });

        expect(increased.amount).toBe(240);
        expect(increased.nextAmount).toBeUndefined();
        expect(increased.membershipExpiryDate).toEqual(
          contribution.membershipExpiryDate
        );

        // The difference for the five months left: (240 - 120) * 5 / 12
        const payments = await waitForPayments(contactId, [
          PaymentStatus.Successful,
          PaymentStatus.Successful,
        ]);
        expect(payments[1]).toMatchObject({
          amount: 50,
          type: PaymentType.Prorated,
        });

        // A decrease is never refunded, it applies from the next renewal
        const decreased = await updateContribution(contactId, {
          amount: 60,
          period: ContributionPeriod.Annually,
          prorate: true,
        });

        expect(decreased).toMatchObject({ amount: 240, nextAmount: 60 });
        expect(await getContributionRow(contactId)).toMatchObject({
          nextAmount: { chargeable: 6000, monthly: 5 },
        });
      });

      it('schedules an increase without proration for the next renewal', async () => {
        const { contactId, clockId } = await createContributor(
          120,
          ContributionPeriod.Annually,
          200
        );

        const scheduled = await updateContribution(contactId, {
          amount: 240,
          period: ContributionPeriod.Annually,
          prorate: false,
        });

        expect(scheduled).toMatchObject({ amount: 120, nextAmount: 240 });

        // The year ends 165 days from now
        await advanceTestClock(clockId, 167 * DAY);

        const payments = await waitForPayments(contactId, [
          PaymentStatus.Successful,
          PaymentStatus.Successful,
        ]);
        expect(payments[1]).toMatchObject({
          amount: 240,
          type: PaymentType.Recurring,
        });

        const renewed = await waitFor('the next amount to apply', async () => {
          const current = await getContribution(contactId);
          return current.amount === 240 ? current : undefined;
        });
        expect(renewed.nextAmount).toBeUndefined();
      });
    });

    it('changes a monthly amount at once without a charge', async () => {
      const { contactId, clockId } = await createContributor(
        5,
        ContributionPeriod.Monthly
      );

      const updated = await updateContribution(contactId, {
        amount: 8,
        period: ContributionPeriod.Monthly,
      });

      expect(updated.amount).toBe(8);
      expect(updated.nextAmount).toBeUndefined();

      // Stripe issues an empty invoice for the change, which is recorded as a
      // prorated payment of nothing
      const payments = await waitForPayments(contactId, [
        PaymentStatus.Successful,
        PaymentStatus.Successful,
      ]);
      expect(payments).toContainEqual(
        expect.objectContaining({ amount: 0, type: PaymentType.Prorated })
      );

      await advanceTestClock(clockId, 32 * DAY);

      const renewed = await waitForPayments(contactId, [
        PaymentStatus.Successful,
        PaymentStatus.Successful,
        PaymentStatus.Successful,
      ]);
      expect(renewed[2]).toMatchObject({
        amount: 8,
        type: PaymentType.Recurring,
      });
    });

    it('changes a monthly contribution to an annual one at the end of the month', async () => {
      const { contactId, clockId, contribution } = await createContributor(
        5,
        ContributionPeriod.Monthly
      );

      const updated = await updateContribution(contactId, {
        amount: 96,
        period: ContributionPeriod.Annually,
      });

      expect(updated).toMatchObject({
        amount: 96,
        period: ContributionPeriod.Annually,
        membershipExpiryDate: contribution.membershipExpiryDate,
      });

      await advanceTestClock(clockId, 32 * DAY);

      // The first, the empty one for the change, then the first year
      const payments = await waitForPayments(contactId, [
        PaymentStatus.Successful,
        PaymentStatus.Successful,
        PaymentStatus.Successful,
      ]);
      expect(payments[2]).toMatchObject({
        amount: 96,
        type: PaymentType.Recurring,
      });

      // The membership now runs for the paid year
      await waitFor('the membership to extend', async () => {
        const expires = (await getContribution(contactId))
          .membershipExpiryDate!;
        return (
          +expires - +contribution.membershipExpiryDate! > 360 * DAY * 1000
        );
      });
    });

    it('refuses changes that are not possible', async () => {
      const { contactId } = await createContributor(
        120,
        ContributionPeriod.Annually
      );

      // An annual contribution can't become monthly while it is paid for
      await expect(
        updateContribution(contactId, {
          amount: 10,
          period: ContributionPeriod.Monthly,
        })
      ).rejects.toMatchObject({
        code: ApiErrorCode.CANT_UPDATE_CONTRIBUTION,
      });

      // Below the minimum monthly amount
      await expect(
        updateContribution(contactId, {
          amount: 6,
          period: ContributionPeriod.Annually,
        })
      ).rejects.toMatchObject({ httpCode: 400 });

      expect(await getContribution(contactId)).toMatchObject({
        amount: 120,
        period: ContributionPeriod.Annually,
      });

      // No saved payment method
      const { contactId: newContactId } = await createClockContact();
      await expect(
        updateContribution(newContactId, {
          amount: 5,
          period: ContributionPeriod.Monthly,
        })
      ).rejects.toMatchObject({
        code: ApiErrorCode.CANT_UPDATE_CONTRIBUTION,
      });
    });

    it('holds back an increase whose payment needs authentication, and keeps it pending after it expires', async () => {
      const { contactId, clockId } = await createContributor(
        120,
        ContributionPeriod.Annually,
        200
      );

      // Replace the card with one that asks for authentication on every
      // payment. Only a browser can complete the setup intent, and completing
      // the flow doesn't check
      await completePaymentMethodUpdate(
        contactId,
        await confirmSetupIntent(
          await startPaymentMethodUpdate(contactId),
          'pm_card_authenticationRequired'
        )
      );

      await expect(
        updateContribution(contactId, {
          amount: 240,
          period: ContributionPeriod.Annually,
          prorate: true,
        })
      ).rejects.toMatchObject({ code: ApiErrorCode.PAYMENT_REQUIRES_ACTION });

      expect(await getContribution(contactId)).toMatchObject({
        amount: 120,
        nextAmount: 240,
        nextAmountPending: true,
      });
      await waitForPayments(contactId, [
        PaymentStatus.Successful,
        PaymentStatus.Pending,
      ]);

      // Stripe gives up on the update 23 hours after it was made and voids
      // its invoice
      await advanceTestClock(clockId, DAY);

      await waitForPayments(contactId, [
        PaymentStatus.Successful,
        PaymentStatus.Cancelled,
      ]);

      // Stripe reports the expiry as customer.subscription.pending_update_expired,
      // which the webhook handler doesn't process, so the amount stays pending
      expect(await getContribution(contactId)).toMatchObject({
        amount: 120,
        nextAmount: 240,
        nextAmountPending: true,
      });
    });

    it('reports a declined prorated increase like one waiting for authentication', async () => {
      const { contactId } = await createContributor(
        120,
        ContributionPeriod.Annually,
        200
      );

      // Replace the card with one that can be saved but declines every charge
      await completePaymentMethodUpdate(
        contactId,
        await confirmSetupIntent(
          await startPaymentMethodUpdate(contactId),
          'pm_card_chargeCustomerFail'
        )
      );

      // No error tells the member that the payment failed
      const updated = await updateContribution(contactId, {
        amount: 240,
        period: ContributionPeriod.Annually,
        prorate: true,
      });

      expect(updated).toMatchObject({
        amount: 120,
        nextAmount: 240,
        nextAmountPending: true,
      });
      await waitForPayments(contactId, [
        PaymentStatus.Successful,
        PaymentStatus.Pending,
      ]);
    });
  }
);
