import {
  ApiErrorCode,
  ContributionPeriod,
  ContributionType,
  GetContactWith,
  MembershipStatus,
  PaymentMethod,
  PaymentStatus,
  PaymentType,
} from '@beabee/beabee-common';
import { waitFor } from '@beabee/test-utils';

import { describe, expect, it } from 'vitest';

import { waitForEmailSubject } from '#utils/mail.ts';
import {
  client,
  completeContribution,
  createClockContact,
  getContribution,
  getContributionRow,
  startContribution,
  waitForPayments,
} from '#utils/stripe-contact.ts';
import {
  DAY,
  advanceTestClock,
  confirmSetupIntent,
  hasStripeKey,
} from '#utils/stripe.ts';

const HOUR = 60 * 60;

describe.skipIf(!hasStripeKey)(
  'Stripe contribution (needs BEABEE_STRIPE_SECRETKEY)',
  () => {
    it('starts a monthly contribution and renews it a month later', async () => {
      const { contactId, clockId } = await createClockContact();
      const clientSecret = await startContribution(contactId, {
        amount: 5,
        period: ContributionPeriod.Monthly,
      });

      const contribution = await completeContribution(
        contactId,
        await confirmSetupIntent(clientSecret, 'pm_card_visa')
      );

      expect(contribution).toMatchObject({
        type: ContributionType.Automatic,
        amount: 5,
        period: ContributionPeriod.Monthly,
        membershipStatus: MembershipStatus.Active,
        membershipExpiryDate: expect.any(Date),
        paymentSource: { method: PaymentMethod.StripeCard, last4: '4242' },
      });

      const [firstPayment] = await waitForPayments(contactId, [
        PaymentStatus.Successful,
      ]);
      expect(firstPayment.amount).toBe(5);

      await advanceTestClock(clockId, 32 * DAY);

      const payments = await waitForPayments(contactId, [
        PaymentStatus.Successful,
        PaymentStatus.Successful,
      ]);
      expect(payments[1].amount).toBe(5);

      const renewed = await waitFor('the membership to extend', async () => {
        const current = await getContribution(contactId);
        return current.membershipExpiryDate! >
          contribution.membershipExpiryDate!
          ? current
          : undefined;
      });
      expect(renewed.membershipStatus).toBe(MembershipStatus.Active);
    });

    it('adds the fee to the charge of a monthly contribution, not to its amount', async () => {
      const { contactId } = await createClockContact();
      const clientSecret = await startContribution(contactId, {
        amount: 10,
        period: ContributionPeriod.Monthly,
        payFee: true,
      });

      const contribution = await completeContribution(
        contactId,
        await confirmSetupIntent(clientSecret, 'pm_card_visa')
      );

      expect(contribution).toMatchObject({ amount: 10, payFee: true });

      const [payment] = await waitForPayments(contactId, [
        PaymentStatus.Successful,
      ]);
      expect(payment).toMatchObject({
        amount: 10.35,
        type: PaymentType.Recurring,
      });
    });

    it('starts an annual contribution and renews it a year later', async () => {
      const { contactId, clockId } = await createClockContact();
      const clientSecret = await startContribution(contactId, {
        amount: 120,
        period: ContributionPeriod.Annually,
      });

      const started = Date.now();
      const contribution = await completeContribution(
        contactId,
        await confirmSetupIntent(clientSecret, 'pm_card_visa')
      );

      expect(contribution).toMatchObject({
        type: ContributionType.Automatic,
        amount: 120,
        period: ContributionPeriod.Annually,
        membershipStatus: MembershipStatus.Active,
      });
      // The membership lasts for the paid year and a grace period
      const membershipDays =
        (+contribution.membershipExpiryDate! - started) / (DAY * 1000);
      expect(membershipDays).toBeGreaterThan(365 + 13);
      expect(membershipDays).toBeLessThan(366 + 15);

      const [firstPayment] = await waitForPayments(contactId, [
        PaymentStatus.Successful,
      ]);
      expect(firstPayment.amount).toBe(120);

      await advanceTestClock(clockId, 367 * DAY);

      const payments = await waitForPayments(contactId, [
        PaymentStatus.Successful,
        PaymentStatus.Successful,
      ]);
      expect(payments[1].amount).toBe(120);

      await waitFor(
        'the membership to extend',
        async () =>
          (await getContribution(contactId)).membershipExpiryDate! >
          contribution.membershipExpiryDate!
      );
    });

    it('rejects a start whose first payment is declined', async () => {
      const { contactId, customerId } = await createClockContact();
      const clientSecret = await startContribution(contactId, {
        amount: 5,
        period: ContributionPeriod.Monthly,
      });

      // The card can be saved but every charge on it is declined
      await expect(
        completeContribution(
          contactId,
          await confirmSetupIntent(clientSecret, 'pm_card_chargeCustomerFail')
        )
      ).rejects.toMatchObject({
        code: ApiErrorCode.PAYMENT_FAILED,
        subCode: 'generic_decline',
      });

      // The card stays saved, the subscription is removed again
      expect(await getContributionRow(contactId)).toMatchObject({
        method: PaymentMethod.StripeCard,
        customerId,
        mandateId: expect.stringMatching(/^pm_/),
        subscriptionId: null,
      });
      expect(await getContribution(contactId)).toMatchObject({
        type: ContributionType.None,
        membershipStatus: MembershipStatus.None,
      });
      const contact = await client.contact.get(contactId, [
        GetContactWith.Roles,
      ]);
      expect(contact.roles).toEqual([]);
    });

    it('rejects a start whose card could not be saved', async () => {
      const { contactId } = await createClockContact();
      const clientSecret = await startContribution(contactId, {
        amount: 5,
        period: ContributionPeriod.Monthly,
      });

      await expect(
        confirmSetupIntent(clientSecret, 'pm_card_chargeDeclined')
      ).rejects.toThrow('Your card was declined');

      const [setupIntentId] = clientSecret.split('_secret_');
      await expect(
        completeContribution(contactId, setupIntentId)
      ).rejects.toMatchObject({ code: ApiErrorCode.BAD_REQUEST });

      expect(await getContributionRow(contactId)).toMatchObject({
        mandateId: null,
        subscriptionId: null,
      });
    });

    it('revokes the membership when a first payment is never authenticated', async () => {
      const { contactId, clockId, email } = await createClockContact();
      const clientSecret = await startContribution(contactId, {
        amount: 5,
        period: ContributionPeriod.Monthly,
      });

      // The setup intent itself is left waiting for authentication too, as
      // only a browser can complete it. Completing the flow doesn't check
      await expect(
        completeContribution(
          contactId,
          await confirmSetupIntent(
            clientSecret,
            'pm_card_authenticationRequired'
          )
        )
      ).rejects.toMatchObject({ code: ApiErrorCode.PAYMENT_REQUIRES_ACTION });

      // The membership starts while the payment waits for authentication
      expect(await getContribution(contactId)).toMatchObject({
        type: ContributionType.Automatic,
        amount: 5,
        membershipStatus: MembershipStatus.Active,
      });
      expect(
        (await getContributionRow(contactId)).subscriptionId
      ).not.toBeNull();
      await waitForPayments(contactId, [PaymentStatus.Pending]);

      // Stripe expires the subscription 23 hours after it was created
      await advanceTestClock(clockId, 24 * HOUR);

      await waitFor(
        'the subscription to be removed',
        async () =>
          (await getContributionRow(contactId)).subscriptionId === null
      );
      await waitForPayments(contactId, [PaymentStatus.Cancelled]);
      await waitForEmailSubject(email, 'Your first payment failed');

      const contact = await client.contact.get(contactId, [
        GetContactWith.Roles,
      ]);
      expect(contact.roles).toEqual([]);

      // Only the membership is revoked, the contribution itself is kept
      const contribution = await getContribution(contactId);
      expect(contribution).toMatchObject({
        type: ContributionType.Automatic,
        amount: 5,
        membershipStatus: MembershipStatus.None,
        paymentSource: { method: PaymentMethod.StripeCard, last4: '3184' },
      });
      expect(contribution.membershipExpiryDate).toBeUndefined();
    });
  }
);
