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
import type { PaymentFlowParamsV2 } from '@beabee/beabee-common';
import { waitFor } from '@beabee/test-utils';
import {
  ActivityEvent,
  PaymentFlow,
  PaymentProviderName,
} from '@beabee/test-utils/database';

import { describe, expect, it } from 'vitest';

import { db, seed } from '#utils/database.ts';
import { waitForEmailSubject } from '#utils/mail.ts';
import {
  client,
  completeContribution,
  createClockContact,
  getContribution,
  getContributionRow,
  startContribution,
  startContributionWithToken,
  startPaymentMethodUpdate,
  updateContribution,
  updatePaymentMethodWithToken,
  waitForPayments,
} from '#utils/stripe-contact.ts';
import {
  DAY,
  SEPA_IBAN,
  advanceTestClock,
  confirmSetupIntent,
  createConfirmationToken,
  createPaidSubscription,
  getCustomerCity,
  getCustomerSubscriptions,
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

/**
 * Leave what a request does that fails after the payment: the flow it took
 * and a paid subscription that names it
 * @param date When the request took the flow
 * @returns The ID of the subscription
 */
async function leavePaidStart(customerId: string, date: Date): Promise<string> {
  const token = await createConfirmationToken('pm_card_visa');
  const flow = await seed.db
    .getRepository<PaymentFlow<PaymentFlowParamsV2>>(PaymentFlow)
    .save({
      date,
      paymentFlowId: '',
      processing: true,
      form: {
        action: 'start-contribution',
        period: ContributionPeriod.Monthly,
        monthlyAmount: 5,
        payFee: false,
      },
      params: { method: PaymentMethod.StripeCard, token },
    });
  return await createPaidSubscription(customerId, flow.id, token);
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

    it('starts a contribution by direct debit, changes it while the first payment is collected and renews it', async () => {
      const { contactId, clockId, customerId, email } =
        await createClockContact();

      const contribution = await startContributionWithToken(
        contactId,
        monthly,
        await createConfirmationToken({
          type: 'sepa_debit',
          sepa_debit: { iban: SEPA_IBAN.paid },
          billing_details: { name: 'Test Member', email },
        }),
        PaymentMethod.StripeSEPA
      );

      expect(contribution).toMatchObject({
        type: ContributionType.Automatic,
        membershipStatus: MembershipStatus.Active,
        paymentSource: { method: PaymentMethod.StripeSEPA, last4: '3000' },
      });
      await waitForPayments(contactId, [PaymentStatus.Pending]);

      // The bank account is the customer's while the payment is collected,
      // so a change isn't held back as it is for a card that waits for its
      // authentication
      const { mandateId, subscriptionId } = await getContributionRow(contactId);
      expect(await getPaymentMethodCustomer(mandateId!)).toBe(customerId);
      const updated = await updateContribution(contactId, {
        amount: 8,
        period: ContributionPeriod.Monthly,
      });
      expect(updated.amount).toBe(8);

      await waitFor('the first payment to be collected', async () => {
        const { items } = await client.contact.payment.list(contactId);
        return items.some(
          (payment) =>
            payment.amount === 5 && payment.status === PaymentStatus.Successful
        );
      });
      expect(await getSubscriptionPaymentMethod(subscriptionId!)).toBe(
        mandateId
      );

      await advanceTestClock(clockId, 32 * DAY);

      await waitFor('the renewal to be collected', async () => {
        const { items } = await client.contact.payment.list(contactId);
        return items.some(
          (payment) =>
            payment.amount === 8 && payment.status === PaymentStatus.Successful
        );
      });
    });

    it('rejects a start whose first payment is declined and stores nothing', async () => {
      const { contactId, customerId } = await createClockContact();

      await expect(
        startContributionWithToken(
          contactId,
          monthly,
          await createConfirmationToken({
            type: 'card',
            card: { token: 'tok_chargeDeclined' },
            billing_details: {
              address: { line1: '1 Test St', city: 'Berlin', country: 'DE' },
            },
          })
        )
      ).rejects.toMatchObject({
        code: ApiErrorCode.PAYMENT_FAILED,
        subCode: 'generic_decline',
      });
      expect(await getCustomerCity(customerId)).toBeNull();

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

    it('starts the contribution a contact paid for when the request never did', async () => {
      const { contactId, customerId } = await createClockContact();
      const subscriptionId = await leavePaidStart(
        customerId,
        new Date(Date.now() - HOUR * 1000)
      );

      // Stripe's event for the paid invoice carries the flow out. The
      // membership is the last thing it writes
      await waitFor(
        'the contribution to start',
        async () =>
          (await getContribution(contactId)).membershipStatus ===
          MembershipStatus.Active
      );
      expect((await getContributionRow(contactId)).subscriptionId).toBe(
        subscriptionId
      );
      expect(await getContribution(contactId)).toMatchObject({
        type: ContributionType.Automatic,
        amount: 5,
        period: ContributionPeriod.Monthly,
        membershipStatus: MembershipStatus.Active,
        paymentSource: { method: PaymentMethod.StripeCard, last4: '4242' },
      });
      await waitForPayments(contactId, [PaymentStatus.Successful]);
    });

    it('leaves a paid start to its request while that can still be running', async () => {
      const { contactId, customerId } = await createClockContact();
      await leavePaidStart(customerId, new Date());

      await waitForPayments(contactId, [PaymentStatus.Successful]);
      expect(await getContributionRow(contactId)).toMatchObject({
        subscriptionId: null,
        mandateId: null,
      });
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

    it('refuses to change a contribution whose first payment waits for authentication', async () => {
      const { contactId } = await createClockContact();
      await expect(
        startContributionWithToken(
          contactId,
          monthly,
          await createConfirmationToken('pm_card_authenticationRequired')
        )
      ).rejects.toMatchObject({ code: ApiErrorCode.PAYMENT_REQUIRES_ACTION });
      const row = await getContributionRow(contactId);

      const refused = { code: ApiErrorCode.CANT_UPDATE_CONTRIBUTION };
      await expect(
        updateContribution(contactId, {
          amount: 10,
          period: ContributionPeriod.Monthly,
        })
      ).rejects.toMatchObject(refused);
      await expect(
        updatePaymentMethodWithToken(
          contactId,
          await createConfirmationToken('pm_card_visa')
        )
      ).rejects.toMatchObject(refused);
      await expect(startPaymentMethodUpdate(contactId)).rejects.toMatchObject(
        refused
      );

      expect(await getContributionRow(contactId)).toEqual(row);
      expect(await getSubscriptionStatus(row.subscriptionId!)).toBe(
        'incomplete'
      );
    });

    it.each([
      [
        'a token',
        async (contactId: string) =>
          await startContributionWithToken(
            contactId,
            { amount: 8, period: ContributionPeriod.Monthly },
            await createConfirmationToken('pm_card_visa')
          ),
      ],
      [
        'a setup intent',
        async (contactId: string) =>
          await completeContribution(
            contactId,
            await confirmSetupIntent(
              await startContribution(contactId, {
                amount: 8,
                period: ContributionPeriod.Monthly,
              }),
              'pm_card_visa'
            )
          ),
      ],
    ])(
      'starts a contribution again with %s while the first payment waits for authentication',
      async (_, startAgain) => {
        const { contactId } = await createClockContact();
        await expect(
          startContributionWithToken(
            contactId,
            monthly,
            await createConfirmationToken('pm_card_authenticationRequired')
          )
        ).rejects.toMatchObject({
          code: ApiErrorCode.PAYMENT_REQUIRES_ACTION,
        });
        const before = await getContributionRow(contactId);

        expect(await startAgain(contactId)).toMatchObject({
          amount: 8,
          membershipStatus: MembershipStatus.Active,
          paymentSource: { method: PaymentMethod.StripeCard, last4: '4242' },
        });

        // The new subscription is paid for at once, the first one is gone
        const row = await getContributionRow(contactId);
        expect(await getSubscriptionStatus(row.subscriptionId!)).toBe('active');
        expect(await getSubscriptionStatus(before.subscriptionId!)).toBe(
          'incomplete_expired'
        );
        expect(await getPaymentMethodCustomer(row.mandateId!)).toBe(
          row.customerId
        );
        await waitFor('the payment of the new subscription', async () => {
          const { items } = await client.contact.payment.list(contactId);
          return items.some(
            (payment) =>
              payment.status === PaymentStatus.Successful &&
              payment.amount === 8
          );
        });
      }
    );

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

      const row = await getContributionRow(contactId);
      expect(row.nextAmount).toBeNull();
      expect(await getSubscriptionPaymentMethod(row.subscriptionId!)).toBe(
        row.mandateId
      );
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

    it('changes nothing for a member whose time is paid for until the card is authenticated', async () => {
      const { contactId } = await createManualContributor();
      const before = await getContribution(contactId);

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

      // Only the customer exists, for the card to be saved to
      const row = await getContributionRow(contactId);
      expect(row).toMatchObject({
        provider: PaymentProviderName.Manual,
        subscriptionId: null,
        customerId: expect.stringMatching(/^cus_/),
        mandateId: null,
      });
      expect(await getCustomerSubscriptions(row.customerId!)).toEqual([]);
      expect(await getContribution(contactId)).toEqual(before);
      expect(before).toMatchObject({
        type: ContributionType.Manual,
        amount: 5,
      });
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

      await expect(
        startContributionWithToken(
          contactId,
          { amount: 10, period: ContributionPeriod.Monthly },
          await createConfirmationToken('pm_card_authenticationRequired')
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
