import {
  ActivityEventType,
  ApiErrorCode,
  ContributionPeriod,
  ContributionType,
  GetContactWith,
  MembershipStatus,
  PaymentMethod,
  PaymentStatus,
} from '@beabee/beabee-common';
import { waitFor } from '@beabee/test-utils';
import {
  ActivityEvent,
  PaymentFlow,
  PaymentProviderName,
} from '@beabee/test-utils/database';

import { describe, expect, it } from 'vitest';

import { db } from '#utils/database.ts';
import { waitForEmailSubject } from '#utils/mail.ts';
import { cleanDatabase } from '#utils/stack.ts';
import {
  client,
  createClockContact,
  getContribution,
  getContributionRow,
  startContributionWithToken,
  waitForPayments,
} from '#utils/stripe-contact.ts';
import {
  DAY,
  advanceTestClock,
  createConfirmationToken,
  getCustomerCity,
  getPaymentMethodCustomer,
  getSubscriptionPaymentMethod,
  getSubscriptionStatus,
  hasStripeKey,
  useConfirmationToken,
} from '#utils/stripe.ts';

const HOUR = 60 * 60;

const monthly = { amount: 5, period: ContributionPeriod.Monthly };

/**
 * Create a contact with a manual monthly contribution of 5 and a membership
 * that runs for another 20 days. With the grace period of 14 days, the time
 * they have paid for ends in six days
 */
async function createManualContributor() {
  const dateExpires = new Date(Date.now() + 20 * DAY * 1000);
  const contact = await createClockContact(0, {
    roles: [{ type: 'member', expires: dateExpires }],
    contribution: {
      provider: PaymentProviderName.Manual,
      period: ContributionPeriod.Monthly,
      monthlyAmount: 5,
      payFee: false,
    },
    paymentAccounts: [
      { provider: PaymentProviderName.Manual, method: PaymentMethod.Manual },
    ],
  });

  return { ...contact, dateExpires };
}

describe.skipIf(!hasStripeKey)(
  'Stripe contribution with a confirmation token (needs BEABEE_STRIPE_SECRETKEY)',
  () => {
    it('starts a monthly contribution and renews it a month later', async () => {
      const { contactId, clockId, customerId } = await createClockContact();

      const contribution = await startContributionWithToken(
        contactId,
        monthly,
        await createConfirmationToken('pm_card_visa')
      );

      expect(contribution).toMatchObject({
        type: ContributionType.Automatic,
        amount: 5,
        period: ContributionPeriod.Monthly,
        membershipStatus: MembershipStatus.Active,
        membershipExpiryDate: expect.any(Date),
        paymentSource: { method: PaymentMethod.StripeCard, last4: '4242' },
      });

      const row = await getContributionRow(contactId);
      expect(row).toMatchObject({
        provider: 'stripe',
        method: PaymentMethod.StripeCard,
        customerId,
        mandateId: expect.stringMatching(/^pm_/),
        subscriptionId: expect.stringMatching(/^sub_/),
      });
      // The subscription charges the card as its own payment method
      expect(await getSubscriptionPaymentMethod(row.subscriptionId!)).toBe(
        row.mandateId
      );

      const [firstPayment] = await waitForPayments(contactId, [
        PaymentStatus.Successful,
      ]);
      expect(firstPayment.amount).toBe(5);

      await advanceTestClock(clockId, 32 * DAY);

      await waitForPayments(contactId, [
        PaymentStatus.Successful,
        PaymentStatus.Successful,
      ]);
      await waitFor(
        'the membership to extend',
        async () =>
          (await getContribution(contactId)).membershipExpiryDate! >
          contribution.membershipExpiryDate!
      );
    });

    it('copies the billing address of the card to the customer', async () => {
      const { contactId, customerId } = await createClockContact();

      await startContributionWithToken(
        contactId,
        monthly,
        await createConfirmationToken({
          type: 'card',
          card: { token: 'tok_visa' },
          billing_details: {
            address: { line1: '1 Test St', city: 'Berlin', country: 'DE' },
          },
        })
      );

      expect(await getCustomerCity(customerId)).toBe('Berlin');
    });

    it('rejects a start whose first payment is declined and stores nothing', async () => {
      const { contactId, customerId } = await createClockContact();

      await expect(
        startContributionWithToken(
          contactId,
          monthly,
          await createConfirmationToken('pm_card_chargeDeclined')
        )
      ).rejects.toMatchObject({
        code: ApiErrorCode.PAYMENT_FAILED,
        subCode: 'generic_decline',
      });

      expect(await getContributionRow(contactId)).toMatchObject({
        provider: null,
        method: null,
        customerId,
        mandateId: null,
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

      // The subscription is removed again, which cancels its payment
      await waitForPayments(contactId, [PaymentStatus.Cancelled]);
    });

    it('offers the authentication of a first payment, and revokes the membership if it never happens', async () => {
      const { contactId, clockId, email } = await createClockContact();

      await expect(
        startContributionWithToken(
          contactId,
          monthly,
          await createConfirmationToken('pm_card_authenticationRequired')
        )
      ).rejects.toMatchObject({
        code: ApiErrorCode.PAYMENT_REQUIRES_ACTION,
        clientSecret: expect.stringMatching(/^pi_.+_secret_/),
      });

      // The membership starts while the payment waits for authentication
      expect(await getContribution(contactId)).toMatchObject({
        type: ContributionType.Automatic,
        amount: 5,
        membershipStatus: MembershipStatus.Active,
        paymentSource: { method: PaymentMethod.StripeCard, last4: '3184' },
      });
      const row = await getContributionRow(contactId);
      expect(row).toMatchObject({
        mandateId: expect.stringMatching(/^pm_/),
        subscriptionId: expect.stringMatching(/^sub_/),
      });
      // The card only attaches to the customer once it is authenticated
      expect(await getPaymentMethodCustomer(row.mandateId!)).toBeNull();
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

      // The card that never attached is forgotten too
      expect((await getContributionRow(contactId)).mandateId).toBeNull();
      const contribution = await getContribution(contactId);
      expect(contribution).toMatchObject({
        type: ContributionType.Automatic,
        amount: 5,
        membershipStatus: MembershipStatus.None,
      });
      expect(contribution.paymentSource).toBeUndefined();
    });

    it('cancels a contribution whose first payment waits for authentication', async () => {
      const { contactId } = await createClockContact();
      await expect(
        startContributionWithToken(
          contactId,
          monthly,
          await createConfirmationToken('pm_card_authenticationRequired')
        )
      ).rejects.toMatchObject({ code: ApiErrorCode.PAYMENT_REQUIRES_ACTION });
      const { subscriptionId } = await getContributionRow(contactId);

      await client.contact.contribution.cancel(contactId);

      expect(await getContributionRow(contactId)).toMatchObject({
        subscriptionId: null,
        mandateId: null,
      });
      expect(await getSubscriptionStatus(subscriptionId!)).toBe(
        'incomplete_expired'
      );
      await waitForPayments(contactId, [PaymentStatus.Cancelled]);
    });

    it('starts a contribution without a first payment when the time already paid for ends', async () => {
      const { contactId, clockId, email, dateExpires } =
        await createManualContributor();

      const contribution = await startContributionWithToken(
        contactId,
        { amount: 8, period: ContributionPeriod.Monthly },
        await createConfirmationToken('pm_card_visa')
      );

      expect(contribution).toMatchObject({
        type: ContributionType.Automatic,
        amount: 8,
        membershipStatus: MembershipStatus.Active,
        paymentSource: { method: PaymentMethod.StripeCard, last4: '4242' },
      });
      expect(
        Math.abs(+contribution.membershipExpiryDate! - +dateExpires)
      ).toBeLessThan(1000);
      await waitForEmailSubject(email, 'Your payment was updated');

      // Stripe sets the card on the subscription once its setup succeeded
      const row = await getContributionRow(contactId);
      await waitFor(
        'the subscription to get its payment method',
        async () =>
          (await getSubscriptionPaymentMethod(row.subscriptionId!)) ===
          row.mandateId
      );
      expect((await client.contact.payment.list(contactId)).items).toEqual([]);

      await advanceTestClock(clockId, 7 * DAY);

      const [payment] = await waitForPayments(contactId, [
        PaymentStatus.Successful,
      ]);
      expect(payment.amount).toBe(8);
    });

    it('cancels a start without a first payment that was never authenticated, a day later', async () => {
      const { contactId, email, dateExpires } = await createManualContributor();

      await expect(
        startContributionWithToken(
          contactId,
          { amount: 8, period: ContributionPeriod.Monthly },
          await createConfirmationToken('pm_card_authenticationRequired')
        )
      ).rejects.toMatchObject({
        code: ApiErrorCode.PAYMENT_REQUIRES_ACTION,
        clientSecret: expect.stringMatching(/^seti_.+_secret_/),
      });

      const { subscriptionId } = await getContributionRow(contactId);
      expect(await getSubscriptionStatus(subscriptionId!)).toBe('active');

      // A start made today is left alone
      await cleanDatabase();
      expect((await getContributionRow(contactId)).subscriptionId).toBe(
        subscriptionId
      );

      await db
        .getRepository(PaymentFlow)
        .update(
          { paymentFlowId: subscriptionId! },
          { date: new Date(Date.now() - 2 * DAY * 1000) }
        );
      await cleanDatabase();

      expect(await getContributionRow(contactId)).toMatchObject({
        provider: 'stripe',
        mandateId: null,
        subscriptionId: null,
      });
      expect(await getSubscriptionStatus(subscriptionId!)).toBe('canceled');
      await waitForEmailSubject(email, 'Your first payment failed');

      // The membership they had before stays, and the contribution wasn't
      // cancelled: it never started
      const contribution = await getContribution(contactId);
      expect(contribution).toMatchObject({
        type: ContributionType.Automatic,
        amount: 8,
        membershipStatus: MembershipStatus.Active,
      });
      expect(
        Math.abs(+contribution.membershipExpiryDate! - +dateExpires)
      ).toBeLessThan(1000);
      expect(contribution.cancellationDate).toBeUndefined();
    });

    it('replaces the card and changes the amount when a subscription already pays', async () => {
      const { contactId, clockId } = await createClockContact();
      await startContributionWithToken(
        contactId,
        monthly,
        await createConfirmationToken('pm_card_visa')
      );
      await waitForPayments(contactId, [PaymentStatus.Successful]);
      const before = await getContributionRow(contactId);

      const contribution = await startContributionWithToken(
        contactId,
        { amount: 10, period: ContributionPeriod.Monthly },
        await createConfirmationToken('pm_card_mastercard')
      );

      expect(contribution).toMatchObject({
        amount: 10,
        paymentSource: { method: PaymentMethod.StripeCard, last4: '4444' },
      });
      const row = await getContributionRow(contactId);
      expect(row.subscriptionId).toBe(before.subscriptionId);
      expect(await getSubscriptionPaymentMethod(row.subscriptionId!)).toBe(
        row.mandateId
      );
      expect(await getPaymentMethodCustomer(before.mandateId!)).toBeNull();

      // Stripe reports the new card as set up after the request has changed
      // the contribution. That report is handled by the time the renewal is
      // recorded, and changes nothing again
      await advanceTestClock(clockId, 32 * DAY);
      // The first, the empty one for the change, then the renewal
      const payments = await waitForPayments(contactId, [
        PaymentStatus.Successful,
        PaymentStatus.Successful,
        PaymentStatus.Successful,
      ]);
      expect(payments[2].amount).toBe(10);
      expect(await getContributionRow(contactId)).toEqual(row);
      expect(
        await db.getRepository(ActivityEvent).countBy({
          targetId: contactId,
          eventType: ActivityEventType.ContactContributionStarted,
        })
      ).toBe(2);
    });

    it('changes nothing for a paying member until the new card is authenticated', async () => {
      const { contactId } = await createClockContact();
      await startContributionWithToken(
        contactId,
        monthly,
        await createConfirmationToken('pm_card_visa')
      );
      await waitForPayments(contactId, [PaymentStatus.Successful]);
      const before = await getContributionRow(contactId);
      const token = await createConfirmationToken(
        'pm_card_authenticationRequired'
      );

      await expect(
        startContributionWithToken(
          contactId,
          { amount: 10, period: ContributionPeriod.Monthly },
          token
        )
      ).rejects.toMatchObject({
        code: ApiErrorCode.PAYMENT_REQUIRES_ACTION,
        clientSecret: expect.stringMatching(/^seti_.+_secret_/),
      });

      expect(await getContributionRow(contactId)).toEqual(before);
      expect(await getContribution(contactId)).toMatchObject({
        amount: 5,
        paymentSource: { method: PaymentMethod.StripeCard, last4: '4242' },
      });
      expect(await getSubscriptionPaymentMethod(before.subscriptionId!)).toBe(
        before.mandateId
      );

      // The nightly clean leaves the abandoned authentication alone: the
      // subscription pays
      const aged = await db
        .getRepository(PaymentFlow)
        .createQueryBuilder()
        .update()
        .set({ date: new Date(Date.now() - 2 * DAY * 1000) })
        .where("params->>'token' = :token", { token })
        .execute();
      expect(aged.affected).toBe(1);
      await cleanDatabase();
      expect(await getContributionRow(contactId)).toEqual(before);
      expect(await getSubscriptionStatus(before.subscriptionId!)).toBe(
        'active'
      );
    });

    it('lets a token start one payment only', async () => {
      const { contactId } = await createClockContact();
      const token = await createConfirmationToken('pm_card_visa');
      await startContributionWithToken(contactId, monthly, token);
      const row = await getContributionRow(contactId);

      await expect(
        startContributionWithToken(contactId, monthly, token)
      ).rejects.toMatchObject({
        code: ApiErrorCode.PAYMENT_FAILED,
        subCode: 'confirmation_token_used',
      });

      expect(await getContributionRow(contactId)).toEqual(row);
    });

    it('rejects a token that was used elsewhere', async () => {
      const { contactId } = await createClockContact();
      const token = await createConfirmationToken('pm_card_visa');
      await useConfirmationToken(token);

      await expect(
        startContributionWithToken(contactId, monthly, token)
      ).rejects.toMatchObject({
        code: ApiErrorCode.PAYMENT_FAILED,
        subCode: 'confirmation_token_used',
      });

      expect(await getContributionRow(contactId)).toMatchObject({
        mandateId: null,
        subscriptionId: null,
      });
    });

    it('rejects a token that does not fit the payment, before anything is stored', async () => {
      const { contactId } = await createClockContact();

      const tokens = [
        // Unknown to Stripe
        'ctoken_unknown',
        // For another payment method than the payment object names
        await createConfirmationToken({
          type: 'sepa_debit',
          sepa_debit: { iban: 'DE89370400440532013000' },
          billing_details: { name: 'Test Clock', email: 'test@example.com' },
        }),
        // Doesn't save the card
        await createConfirmationToken('pm_card_visa', {}, false),
        // Returns to an origin that isn't trusted
        await createConfirmationToken('pm_card_visa', {
          return_url: 'https://example.com/return',
        }),
      ];
      for (const token of tokens) {
        await expect(
          startContributionWithToken(contactId, monthly, token)
        ).rejects.toMatchObject({ code: ApiErrorCode.BAD_REQUEST });
      }

      // iDEAL has no payment object yet, so the client's types leave it out
      await expect(
        client.contact.contribution.fetch.post(`/${contactId}/contribution`, {
          ...monthly,
          payFee: false,
          payment: {
            method: PaymentMethod.StripeIdeal,
            token: await createConfirmationToken('pm_card_visa'),
          },
        })
      ).rejects.toMatchObject({ code: ApiErrorCode.BAD_REQUEST });

      expect(await getContributionRow(contactId)).toMatchObject({
        provider: null,
        method: null,
        mandateId: null,
        subscriptionId: null,
      });
    });
  }
);
