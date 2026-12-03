import {
  ActivityEventType,
  ApiErrorCode,
  ContributionPeriod,
  ContributionType,
  MembershipStatus,
  PaymentMethod,
  PaymentStatus,
  PaymentType,
} from '@beabee/beabee-common';

import { describe, expect, it, onTestFinished } from 'vitest';

import {
  client,
  completePayment,
  completePaymentMethodUpdate,
  createClockContact,
  createContributor,
  getContribution,
  getContributionRow,
  startPayment,
  startPaymentMethodUpdate,
  waitForPayments,
} from '#utils/stripe-contact.ts';
import {
  DAY,
  advanceTestClock,
  confirmSepaSetupIntent,
  confirmSetupIntent,
  deleteCustomer,
  getPaymentMethodCustomer,
  getSetupIntentPaymentMethod,
  getSubscriptionStatus,
  hasStripeKey,
} from '#utils/stripe.ts';
import { waitFor } from '#utils/wait.ts';

describe.skipIf(!hasStripeKey)(
  'Stripe one-time payment (needs BEABEE_STRIPE_SECRETKEY)',
  () => {
    it('charges a contributor once without touching their contribution', async () => {
      const { contactId, contribution } = await createContributor(
        5,
        ContributionPeriod.Monthly
      );
      const before = await getContributionRow(contactId);

      const setupIntentId = await confirmSetupIntent(
        await startPayment(contactId, 20),
        'pm_card_mastercard'
      );
      await completePayment(contactId, setupIntentId);

      const payments = await waitForPayments(contactId, [
        PaymentStatus.Successful,
        PaymentStatus.Successful,
      ]);
      expect(
        payments.find((p) => p.type === PaymentType.OneTime)
      ).toMatchObject({ amount: 20 });

      // The card used for the payment is not kept
      const paymentMethodId = await getSetupIntentPaymentMethod(setupIntentId);
      await waitFor(
        'the card to be detached',
        async () => (await getPaymentMethodCustomer(paymentMethodId)) === null
      );

      expect(await getContributionRow(contactId)).toEqual(before);
      expect(await getContribution(contactId)).toEqual(contribution);
    });

    it('charges a contact without a contribution once', async () => {
      const email = `stripe-one-time-${Date.now()}@example.com`;
      const contact = await client.contact.create({
        email,
        firstname: 'Test',
        lastname: 'Donor',
      });
      onTestFinished(() => client.contact.delete(contact.id));

      await completePayment(
        contact.id,
        await confirmSetupIntent(
          await startPayment(contact.id, 20),
          'pm_card_visa'
        )
      );

      // Deleting the contact doesn't remove this customer
      const { customerId, method } = await getContributionRow(contact.id);
      onTestFinished(() => deleteCustomer(customerId!));
      expect(customerId).toMatch(/^cus_/);
      expect(method).toBeNull();

      const [payment] = await waitForPayments(contact.id, [
        PaymentStatus.Successful,
      ]);
      expect(payment).toMatchObject({ amount: 20, type: PaymentType.OneTime });

      // The Stripe customer is no part of a contribution
      const contribution = await getContribution(contact.id);
      expect(contribution).toMatchObject({
        type: ContributionType.None,
        membershipStatus: MembershipStatus.None,
        paymentSource: { method: null },
      });
      expect(contribution.paymentSource).not.toHaveProperty('reference');
    });

    it('reports a declined one-time payment and marks it as failed', async () => {
      const { contactId } = await createClockContact();

      const setupIntentId = await confirmSetupIntent(
        await startPayment(contactId, 20),
        'pm_card_chargeCustomerFail'
      );
      await expect(
        completePayment(contactId, setupIntentId)
      ).rejects.toMatchObject({
        code: ApiErrorCode.PAYMENT_FAILED,
        subCode: 'generic_decline',
      });

      const [payment] = await waitForPayments(contactId, [
        PaymentStatus.Failed,
      ]);
      expect(payment).toMatchObject({ amount: 20, type: PaymentType.OneTime });

      const paymentMethodId = await getSetupIntentPaymentMethod(setupIntentId);
      await waitFor(
        'the card to be detached',
        async () => (await getPaymentMethodCustomer(paymentMethodId)) === null
      );

      // The failure is recorded twice
      const { items } = await client.contact.listActivity(contactId);
      expect(
        items.filter(
          (event) => event.eventType === ActivityEventType.ContactPaymentFailed
        )
      ).toHaveLength(2);
    });

    it('fails a one-time payment that needs authentication', async () => {
      const { contactId } = await createClockContact();

      const setupIntentId = await confirmSetupIntent(
        await startPayment(contactId, 20),
        'pm_card_authenticationRequired'
      );
      // The member is not offered the authentication, and the failure has
      // no reason
      await expect(
        completePayment(contactId, setupIntentId)
      ).rejects.toMatchObject({
        code: ApiErrorCode.PAYMENT_FAILED,
        subCode: undefined,
      });

      await waitForPayments(contactId, [PaymentStatus.Failed]);
      const paymentMethodId = await getSetupIntentPaymentMethod(setupIntentId);
      await waitFor(
        'the card to be detached',
        async () => (await getPaymentMethodCustomer(paymentMethodId)) === null
      );
    });

    it('takes a one-time payment from a manual contributor with a reference', async () => {
      const contact = await client.contact.create({
        email: `stripe-one-time-${Date.now()}@example.com`,
        firstname: 'Test',
        lastname: 'Manual',
      });
      onTestFinished(() => client.contact.delete(contact.id));
      await client.contact.contribution.forceUpdate(contact.id, {
        type: ContributionType.Manual,
        amount: 5,
        period: ContributionPeriod.Monthly,
        reference: 'REF-1',
      });

      await completePayment(
        contact.id,
        await confirmSetupIntent(
          await startPayment(contact.id, 20),
          'pm_card_visa'
        )
      );

      const { customerId, method } = await getContributionRow(contact.id);
      onTestFinished(() => deleteCustomer(customerId!));
      expect(customerId).toMatch(/^cus_/);
      expect(method).toBeNull();

      await waitForPayments(contact.id, [PaymentStatus.Successful]);

      // The payment leaves the manual contribution as it was
      expect(await getContribution(contact.id)).toMatchObject({
        type: ContributionType.Manual,
        amount: 5,
        paymentSource: { method: null, reference: 'REF-1' },
      });
    });
  }
);

describe.skipIf(!hasStripeKey)(
  'Stripe payment method update (needs BEABEE_STRIPE_SECRETKEY)',
  () => {
    it('replaces the saved card and charges the new one at renewal', async () => {
      const { contactId, clockId } = await createContributor(
        5,
        ContributionPeriod.Monthly
      );
      const before = await getContributionRow(contactId);

      const updated = await completePaymentMethodUpdate(
        contactId,
        await confirmSetupIntent(
          await startPaymentMethodUpdate(contactId),
          'pm_card_mastercard'
        )
      );

      expect(updated.paymentSource).toMatchObject({
        method: PaymentMethod.StripeCard,
        last4: '4444',
      });
      const after = await getContributionRow(contactId);
      expect(after).toMatchObject({
        customerId: before.customerId,
        subscriptionId: before.subscriptionId,
      });
      expect(after.mandateId).not.toBe(before.mandateId);
      expect(await getPaymentMethodCustomer(before.mandateId!)).toBeNull();
      expect(await getPaymentMethodCustomer(after.mandateId!)).toBe(
        before.customerId
      );

      await advanceTestClock(clockId, 32 * DAY);

      await waitForPayments(contactId, [
        PaymentStatus.Successful,
        PaymentStatus.Successful,
      ]);
    });

    it('ends the subscription when the type of payment method changes', async () => {
      const { contactId, email, contribution } = await createContributor(
        5,
        ContributionPeriod.Monthly
      );
      const before = await getContributionRow(contactId);

      const { data: flow } = await client.contact.paymentMethod.fetch.put<{
        clientSecret: string;
      }>(`/${contactId}/payment-method`, {
        completeUrl: client.signup.completeUrl,
        paymentMethod: PaymentMethod.StripeSEPA,
      });
      const updated = await completePaymentMethodUpdate(
        contactId,
        await confirmSepaSetupIntent(flow.clientSecret, email)
      );

      // The contact keeps their Stripe customer but gets no new subscription
      const after = await getContributionRow(contactId);
      expect(after).toMatchObject({
        method: PaymentMethod.StripeSEPA,
        customerId: before.customerId,
        subscriptionId: null,
      });
      expect(await getSubscriptionStatus(before.subscriptionId!)).toBe(
        'canceled'
      );

      // Yet the contribution still looks active
      expect(updated).toMatchObject({
        type: ContributionType.Automatic,
        amount: 5,
        membershipStatus: MembershipStatus.Active,
        membershipExpiryDate: contribution.membershipExpiryDate,
        paymentSource: { method: PaymentMethod.StripeSEPA },
      });
      expect(updated.cancellationDate).toBeUndefined();
    });
  }
);
