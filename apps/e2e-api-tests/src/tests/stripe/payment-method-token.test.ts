import {
  ApiErrorCode,
  ContributionPeriod,
  PaymentMethod,
  PaymentStatus,
} from '@beabee/beabee-common';
import { PaymentFlow } from '@beabee/test-utils/database';

import { describe, expect, it } from 'vitest';

import type { ClockContact } from '#types/index.ts';
import { db } from '#utils/database.ts';
import {
  completePaymentMethodUpdate,
  createClockContact,
  createContributor,
  getContribution,
  getContributionRow,
  startContributionWithToken,
  startPaymentMethodUpdate,
  updatePaymentMethodWithToken,
  waitForPayments,
} from '#utils/stripe-contact.ts';
import {
  DAY,
  advanceTestClock,
  confirmSetupIntent,
  createConfirmationToken,
  getPaymentMethodCustomer,
  getSubscriptionPaymentMethod,
  hasStripeKey,
} from '#utils/stripe.ts';

/** Create a contact whose card contribution a confirmation token started */
async function createTokenContributor(): Promise<ClockContact> {
  const contact = await createClockContact();
  await startContributionWithToken(
    contact.contactId,
    { amount: 5, period: ContributionPeriod.Monthly },
    await createConfirmationToken('pm_card_visa')
  );
  await waitForPayments(contact.contactId, [PaymentStatus.Successful]);
  return contact;
}

/**
 * Check that the contact pays with a new card: the subscription charges it
 * as its own, the previous one is detached and the next renewal is paid
 */
async function expectReplacedCard(
  { contactId, clockId }: ClockContact,
  previousMandateId: string
): Promise<void> {
  const row = await getContributionRow(contactId);
  expect(row.mandateId).not.toBe(previousMandateId);
  expect(await getSubscriptionPaymentMethod(row.subscriptionId!)).toBe(
    row.mandateId
  );
  expect(await getPaymentMethodCustomer(previousMandateId)).toBeNull();

  await advanceTestClock(clockId, 32 * DAY);

  await waitForPayments(contactId, [
    PaymentStatus.Successful,
    PaymentStatus.Successful,
  ]);
}

describe.skipIf(!hasStripeKey)(
  'Stripe payment method with a confirmation token (needs BEABEE_STRIPE_SECRETKEY)',
  () => {
    it('replaces the card and charges the new one at the renewal', async () => {
      const contact = await createTokenContributor();
      const before = await getContributionRow(contact.contactId);

      const contribution = await updatePaymentMethodWithToken(
        contact.contactId,
        await createConfirmationToken('pm_card_mastercard')
      );

      expect(contribution.paymentSource).toMatchObject({
        method: PaymentMethod.StripeCard,
        last4: '4444',
      });
      await expectReplacedCard(contact, before.mandateId!);
    });

    it('keeps the card when the new one is declined', async () => {
      const { contactId } = await createTokenContributor();
      const before = await getContributionRow(contactId);

      await expect(
        updatePaymentMethodWithToken(
          contactId,
          await createConfirmationToken('pm_card_chargeDeclined')
        )
      ).rejects.toMatchObject({
        code: ApiErrorCode.PAYMENT_FAILED,
        subCode: 'generic_decline',
      });

      expect(await getContributionRow(contactId)).toEqual(before);
      expect(await getPaymentMethodCustomer(before.mandateId!)).not.toBeNull();
    });

    it('offers the authentication of a new card and keeps the current one until then', async () => {
      const { contactId } = await createTokenContributor();
      const before = await getContributionRow(contactId);

      await expect(
        updatePaymentMethodWithToken(
          contactId,
          await createConfirmationToken('pm_card_authenticationRequired')
        )
      ).rejects.toMatchObject({
        code: ApiErrorCode.PAYMENT_REQUIRES_ACTION,
        clientSecret: expect.stringMatching(/^seti_.+_secret_/),
      });

      expect(await getContributionRow(contactId)).toEqual(before);
      expect(await getSubscriptionPaymentMethod(before.subscriptionId!)).toBe(
        before.mandateId
      );
      expect((await getContribution(contactId)).paymentSource).toMatchObject({
        last4: '4242',
      });
      // The nightly clean only looks at subscriptions a start waits on
      expect(
        await db
          .getRepository(PaymentFlow)
          .existsBy({ paymentFlowId: before.subscriptionId! })
      ).toBe(false);
    });

    it('replaces the card of a contribution that a payment flow started', async () => {
      const contact = await createContributor(5, ContributionPeriod.Monthly);
      const before = await getContributionRow(contact.contactId);

      const contribution = await updatePaymentMethodWithToken(
        contact.contactId,
        await createConfirmationToken('pm_card_mastercard')
      );

      expect(contribution.paymentSource).toMatchObject({ last4: '4444' });
      await expectReplacedCard(contact, before.mandateId!);
    });

    it('replaces the card of a contribution that a token started through a payment flow', async () => {
      const contact = await createTokenContributor();
      const before = await getContributionRow(contact.contactId);

      const contribution = await completePaymentMethodUpdate(
        contact.contactId,
        await confirmSetupIntent(
          await startPaymentMethodUpdate(contact.contactId),
          'pm_card_mastercard'
        )
      );

      expect(contribution.paymentSource).toMatchObject({ last4: '4444' });
      await expectReplacedCard(contact, before.mandateId!);
    });
  }
);
