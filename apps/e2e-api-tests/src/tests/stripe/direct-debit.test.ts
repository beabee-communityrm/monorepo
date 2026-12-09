import {
  ActivityEventType,
  ContributionPeriod,
  ContributionType,
  MembershipStatus,
  PaymentMethod,
  PaymentStatus,
} from '@beabee/beabee-common';

import { describe, expect, it } from 'vitest';

import type { ClockContributor } from '#types/index.ts';
import {
  client,
  completeContribution,
  completePaymentMethodUpdate,
  createClockContact,
  getContribution,
  getContributionRow,
  startContribution,
  startPaymentMethodUpdate,
  waitForPayments,
} from '#utils/stripe-contact.ts';
import {
  DAY,
  SEPA_IBAN,
  advanceTestClock,
  confirmSepaSetupIntent,
  getSubscriptionStatus,
  hasStripeKey,
} from '#utils/stripe.ts';
import { waitFor } from '#utils/wait.ts';

/** Start a monthly contribution that is paid by SEPA Direct Debit */
async function startDirectDebit(iban: string): Promise<ClockContributor> {
  const contact = await createClockContact(0, PaymentMethod.StripeSEPA);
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
async function replaceBankAccount(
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

async function waitForFailedPayment(contactId: string): Promise<void> {
  await waitFor('the failed payment event', async () => {
    const { items } = await client.contact.listActivity(contactId);
    return items.some(
      (event) => event.eventType === ActivityEventType.ContactPaymentFailed
    );
  });
}

describe.skipIf(!hasStripeKey)(
  'Stripe direct debit (needs BEABEE_STRIPE_SECRETKEY)',
  () => {
    it('grants the membership while the first payment is pending', async () => {
      const { contactId, contribution } = await startDirectDebit(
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

    it(
      'extends the membership only once a renewal is paid',
      { timeout: 600000 },
      async () => {
        const contributor = await startDirectDebit(SEPA_IBAN.paid);
        const { contactId, clockId, contribution } = contributor;
        await waitForPayments(contactId, [PaymentStatus.Successful]);
        await replaceBankAccount(contributor, SEPA_IBAN.paidSlowly);

        await advanceTestClock(clockId, 32 * DAY);

        // The grace period is what keeps the contact a member meanwhile
        await waitForPayments(contactId, [
          PaymentStatus.Successful,
          PaymentStatus.Pending,
        ]);
        expect((await getContribution(contactId)).membershipExpiryDate).toEqual(
          contribution.membershipExpiryDate
        );

        await waitFor(
          'the renewal to be paid',
          async () =>
            (await client.contact.payment.list(contactId)).items.every(
              (payment) => payment.status === PaymentStatus.Successful
            ),
          400000
        );
        const renewed = await waitFor('the membership to extend', async () => {
          const current = await getContribution(contactId);
          return current.membershipExpiryDate! >
            contribution.membershipExpiryDate!
            ? current
            : undefined;
        });
        expect(renewed.membershipStatus).toBe(MembershipStatus.Active);
      }
    );

    it('records a failed renewal and leaves the membership to run out', async () => {
      const contributor = await startDirectDebit(SEPA_IBAN.paid);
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

    it('keeps the membership a failed first payment was granted', async () => {
      const { contactId, contribution } = await startDirectDebit(
        SEPA_IBAN.failed
      );
      await waitForFailedPayment(contactId);

      // The subscription is left unpaid here too, so nothing ends the
      // contribution
      await waitForPayments(contactId, [PaymentStatus.Pending]);
      const current = await getContribution(contactId);
      expect(current).toMatchObject({
        type: ContributionType.Automatic,
        membershipStatus: MembershipStatus.Active,
        membershipExpiryDate: contribution.membershipExpiryDate,
      });
      expect(current.cancellationDate).toBeUndefined();
    });

    it('collects a payment that was pending when the contribution was cancelled', async () => {
      const { contactId, contribution } = await startDirectDebit(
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
