import {
  ApiErrorCode,
  ContributionPeriod,
  ContributionType,
  MembershipStatus,
  PaymentMethod,
  PaymentStatus,
  type StartManualContributionData,
} from '@beabee/beabee-common';
import { ContactPaymentAccount } from '@beabee/core/models';
import { PaymentProviderName } from '@beabee/core/type';

import { describe, expect, it } from 'vitest';

import { getDataSource } from '#utils/database.ts';
import { waitForEmailSubject } from '#utils/mail.ts';
import {
  client,
  completeContribution,
  createClockContact,
  createContributor,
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

/**
 * Create a contact with a manual monthly contribution of 5
 * @param daysLeft How long their membership still runs
 */
async function createManualContributor(daysLeft: number) {
  const contact = await createClockContact();
  const dateExpires = new Date(Date.now() + daysLeft * DAY * 1000);

  await client.contact.contribution.startManual(contact.contactId, {
    amount: 5,
    period: ContributionPeriod.Monthly,
    payment: { method: PaymentMethod.Manual },
  });
  await client.contact.role.update(contact.contactId, 'member', {
    dateAdded: new Date(),
    dateExpires,
  });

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
      // Only a manual contributor has a manual account
      expect(
        await (
          await getDataSource()
        )
          .getRepository(ContactPaymentAccount)
          .existsBy({ contactId, provider: PaymentProviderName.Manual })
      ).toBe(false);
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

    it('refuses a manual contribution while a subscription runs, and allows it after cancelling', async () => {
      const { contactId } = await createContributor(
        5,
        ContributionPeriod.Monthly
      );
      const manual: StartManualContributionData = {
        amount: 7,
        period: ContributionPeriod.Monthly,
        payment: { method: PaymentMethod.Manual, reference: 'REF-2' },
      };

      await expect(
        client.contact.contribution.startManual(contactId, manual)
      ).rejects.toMatchObject({
        code: ApiErrorCode.CANT_UPDATE_CONTRIBUTION,
      });

      await client.contact.contribution.cancel(contactId);

      expect(
        await client.contact.contribution.startManual(contactId, manual)
      ).toMatchObject({
        type: ContributionType.Manual,
        amount: 7,
        paymentSource: { method: PaymentMethod.Manual, reference: 'REF-2' },
      });
      // Nothing of the cancelled contribution is left
      expect(await getContributionRow(contactId)).toMatchObject({
        provider: 'manual',
        cancelledAt: null,
        subscriptionId: null,
      });
    });
  }
);
