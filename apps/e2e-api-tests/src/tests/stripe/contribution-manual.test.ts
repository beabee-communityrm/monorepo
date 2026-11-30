import {
  ContributionPeriod,
  ContributionType,
  MembershipStatus,
  PaymentStatus,
} from '@beabee/beabee-common';

import { describe, expect, it } from 'vitest';

import { waitForEmailSubject } from '#utils/mail.ts';
import {
  client,
  completeContribution,
  createClockContact,
  getContributionRow,
  startContribution,
  useClockCustomer,
  waitForPayments,
} from '#utils/stripe-contact.ts';
import {
  DAY,
  advanceTestClock,
  confirmSetupIntent,
  hasStripeKey,
} from '#utils/stripe.ts';

/**
 * Create a contact with a manual monthly contribution of 5
 * @param daysLeft How long their membership still runs
 */
async function createManualContributor(daysLeft: number) {
  const contact = await createClockContact();
  const dateExpires = new Date(Date.now() + daysLeft * DAY * 1000);

  await client.contact.contribution.forceUpdate(contact.contactId, {
    type: ContributionType.Manual,
    amount: 5,
    period: ContributionPeriod.Monthly,
  });
  await client.contact.role.update(contact.contactId, 'member', {
    dateAdded: new Date(),
    dateExpires,
  });
  // Setting a manual contribution replaces the customer with its reference
  await useClockCustomer(contact.contactId, contact.customerId);

  return { ...contact, dateExpires };
}

async function startCardContribution(contactId: string, amount: number) {
  return await completeContribution(
    contactId,
    await confirmSetupIntent(
      await startContribution(contactId, {
        amount,
        period: ContributionPeriod.Monthly,
      }),
      'pm_card_visa'
    )
  );
}

describe.skipIf(!hasStripeKey)(
  'Stripe contribution from a manual one (needs BEABEE_STRIPE_SECRETKEY)',
  () => {
    it('charges for the first time when the time already paid for ends', async () => {
      // The grace period is 14 days, so the paid time ends in six days
      const { contactId, clockId, email, dateExpires } =
        await createManualContributor(20);

      const contribution = await startCardContribution(contactId, 8);

      expect(contribution).toMatchObject({
        type: ContributionType.Automatic,
        amount: 8,
        period: ContributionPeriod.Monthly,
        membershipStatus: MembershipStatus.Active,
      });
      expect(
        Math.abs(+contribution.membershipExpiryDate! - +dateExpires)
      ).toBeLessThan(1000);
      expect((await getContributionRow(contactId)).nextAmount).toBeNull();
      await waitForEmailSubject(email, 'Your payment was updated');

      // Nothing is charged yet, Stripe only issues an empty invoice
      const [first] = await waitForPayments(contactId, [
        PaymentStatus.Successful,
      ]);
      expect(first.amount).toBe(0);

      await advanceTestClock(clockId, 7 * DAY);

      const payments = await waitForPayments(contactId, [
        PaymentStatus.Successful,
        PaymentStatus.Successful,
      ]);
      expect(payments[1].amount).toBe(8);
    });

    it('charges the previous amount at once inside the grace period', async () => {
      const { contactId } = await createManualContributor(5);

      const contribution = await startCardContribution(contactId, 8);

      expect(contribution).toMatchObject({
        type: ContributionType.Automatic,
        amount: 8,
        membershipStatus: MembershipStatus.Active,
      });

      const payments = await waitForPayments(contactId, [
        PaymentStatus.Successful,
        PaymentStatus.Successful,
      ]);
      // The change to the new amount adds an empty invoice
      expect(payments.map((payment) => payment.amount).sort()).toEqual([0, 5]);
    });
  }
);
