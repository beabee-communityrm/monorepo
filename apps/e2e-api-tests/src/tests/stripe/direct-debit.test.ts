import {
  ActivityEventType,
  ContributionPeriod,
  ContributionType,
  MembershipStatus,
  PaymentMethod,
  PaymentStatus,
} from '@beabee/beabee-common';
import { waitFor } from '@beabee/test-utils';

import { describe, expect, it } from 'vitest';

import {
  client,
  createDirectDebitContributor,
  getContribution,
  getContributionRow,
  replaceBankAccount,
  waitForPayments,
} from '#utils/stripe-contact.ts';
import {
  DAY,
  SEPA_IBAN,
  advanceTestClock,
  getSubscriptionStatus,
  hasStripeKey,
} from '#utils/stripe.ts';

async function waitForFailedPayment(contactId: string): Promise<void> {
  await waitFor('the failed payment event', async () => {
    const { items } = await client.contact.listActivity(contactId);
    return items.some(
      (event) => event.eventType === ActivityEventType.ContactPaymentFailed
    );
  });
}

async function waitForRevokedMembership(contactId: string): Promise<void> {
  await waitFor(
    'the membership to be revoked',
    async () =>
      (await getContribution(contactId)).membershipStatus ===
      MembershipStatus.None
  );
}

describe.skipIf(!hasStripeKey)(
  'Stripe direct debit (needs BEABEE_STRIPE_SECRETKEY)',
  () => {
    it('grants the membership while the first payment is pending', async () => {
      const { contactId, contribution } = await createDirectDebitContributor(
        SEPA_IBAN.paid
      );

      expect(contribution).toMatchObject({
        type: ContributionType.Automatic,
        amount: 5,
        period: ContributionPeriod.Monthly,
        membershipStatus: MembershipStatus.Active,
        membershipExpiryDate: expect.any(Date),
        paymentSource: { method: PaymentMethod.StripeSEPA, last4: '3000' },
      });
      await waitForPayments(contactId, [PaymentStatus.Pending]);

      const [payment] = await waitForPayments(contactId, [
        PaymentStatus.Successful,
      ]);
      expect(payment.amount).toBe(5);
      expect((await getContribution(contactId)).membershipExpiryDate).toEqual(
        contribution.membershipExpiryDate
      );
    });

    it('records a failed renewal and leaves the membership to run out', async () => {
      const contributor = await createDirectDebitContributor(SEPA_IBAN.paid);
      const { contactId, clockId, contribution } = contributor;
      await waitForPayments(contactId, [PaymentStatus.Successful]);
      await replaceBankAccount(contributor, SEPA_IBAN.failed);

      await advanceTestClock(clockId, 32 * DAY);
      await waitForFailedPayment(contactId);

      // What Stripe does with the subscription then is set in the Stripe
      // account
      const { subscriptionId } = await getContributionRow(contactId);
      expect(await getSubscriptionStatus(subscriptionId!)).toBe('unpaid');

      await waitForPayments(contactId, [
        PaymentStatus.Successful,
        PaymentStatus.Pending,
      ]);
      const current = await getContribution(contactId);
      expect(current.membershipExpiryDate).toEqual(
        contribution.membershipExpiryDate
      );
      expect(current.cancellationDate).toBeUndefined();
    });

    it('ends a contribution whose first payment fails', async () => {
      const { contactId, contribution } = await createDirectDebitContributor(
        SEPA_IBAN.failed
      );
      expect(contribution.membershipStatus).toBe(MembershipStatus.Active);
      const { subscriptionId } = await getContributionRow(contactId);

      await waitForFailedPayment(contactId);
      await waitForRevokedMembership(contactId);
      // The membership is revoked before the subscription is cancelled
      await waitFor(
        'the subscription to be cancelled',
        async () =>
          (await getSubscriptionStatus(subscriptionId!)) === 'canceled'
      );

      expect((await getContributionRow(contactId)).subscriptionId).toBeNull();
      // The subscription's end is not recorded as a cancellation
      expect(
        (await getContribution(contactId)).cancellationDate
      ).toBeUndefined();
    });

    it('revokes the membership when the first payment fails after a cancellation', async () => {
      const { contactId } = await createDirectDebitContributor(
        SEPA_IBAN.failed
      );
      await client.contact.contribution.cancel(contactId);
      expect((await getContribution(contactId)).membershipStatus).toBe(
        MembershipStatus.Expiring
      );

      await waitForFailedPayment(contactId);
      await waitForRevokedMembership(contactId);
    });

    it('collects a payment that was pending when the contribution was cancelled', async () => {
      const { contactId, contribution } = await createDirectDebitContributor(
        SEPA_IBAN.paid
      );
      const { subscriptionId } = await getContributionRow(contactId);
      await waitForPayments(contactId, [PaymentStatus.Pending]);

      await client.contact.contribution.cancel(contactId);
      expect(await getSubscriptionStatus(subscriptionId!)).toBe('canceled');

      // Cancelling the subscription does not stop a debit that is under way
      await waitForPayments(contactId, [PaymentStatus.Successful]);
      const current = await getContribution(contactId);
      expect(current).toMatchObject({
        membershipStatus: MembershipStatus.Expiring,
        membershipExpiryDate: contribution.membershipExpiryDate,
        cancellationDate: expect.any(Date),
      });
    });
  }
);
