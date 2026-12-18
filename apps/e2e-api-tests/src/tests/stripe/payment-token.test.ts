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
import { waitFor } from '@beabee/test-utils';
import {
  ContactContribution,
  PaymentFlow,
  PaymentProviderName,
} from '@beabee/test-utils/database';

import {
  afterAll,
  beforeAll,
  describe,
  expect,
  it,
  onTestFinished,
} from 'vitest';

import { db, seed } from '#utils/database.ts';
import { getEmails, waitForEmailSubject } from '#utils/mail.ts';
import { cleanDatabase } from '#utils/stack.ts';
import {
  client,
  createClockContact,
  createContributor,
  createPaymentWithToken,
  getContribution,
  getContributionRow,
  waitForPayments,
} from '#utils/stripe-contact.ts';
import {
  SEPA_IBAN,
  createConfirmationToken,
  deleteCustomer,
  getCustomerCity,
  getCustomerPaymentMethods,
  hasStripeKey,
} from '#utils/stripe.ts';

const PAID_SUBJECT = 'Thank you for your one-time payment';
const FAILED_SUBJECT = 'Your one-time payment failed';

/**
 * Create a confirmation token as Stripe Elements does for a payment that
 * doesn't save its payment method
 */
async function createPaymentToken(paymentMethod: string): Promise<string> {
  return await createConfirmationToken(paymentMethod, {}, false);
}

/** Create a contact who has no Stripe customer yet */
async function createContact(): Promise<{ contactId: string; email: string }> {
  const contact = await seed.contact({ lastname: 'Donor' });
  onTestFinished(() => client.contact.delete(contact.id));
  return { contactId: contact.id, email: contact.email };
}

async function getFlowIds(paymentId: string): Promise<string[]> {
  const flows = await db
    .getRepository(PaymentFlow)
    .findBy({ paymentFlowId: paymentId });
  return flows.map((flow) => flow.id);
}

describe.skipIf(!hasStripeKey)(
  'Stripe one-time payment with a confirmation token (needs BEABEE_STRIPE_SECRETKEY)',
  () => {
    // The emails have no default, so nothing is sent without an override
    beforeAll(async () => {
      await seed.email({
        templateId: 'one-time-donation',
        subject: PAID_SUBJECT,
        body: '<p>*|AMOUNT|*</p>',
      });
      await seed.email({
        templateId: 'one-time-donation-failed',
        subject: FAILED_SUBJECT,
        body: '<p>*|AMOUNT|*</p>',
      });
    });
    afterAll(async () => {
      await client.email.template.delete('one-time-donation');
      await client.email.template.delete('one-time-donation-failed');
    });

    it('takes the payment at once and keeps nothing of the card', async () => {
      const { contactId, email } = await createContact();

      await createPaymentWithToken(
        contactId,
        20,
        await createConfirmationToken(
          {
            type: 'card',
            card: { token: 'tok_visa' },
            billing_details: {
              address: { line1: '1 Test St', city: 'Berlin', country: 'DE' },
            },
          },
          {},
          false
        )
      );

      // Deleting the contact doesn't remove this customer
      const { customerId, method, mandateId } =
        await getContributionRow(contactId);
      onTestFinished(() => deleteCustomer(customerId!));
      expect(customerId).toMatch(/^cus_/);
      expect(method).toBeNull();
      expect(mandateId).toBeNull();

      const [payment] = await waitForPayments(contactId, [
        PaymentStatus.Successful,
      ]);
      expect(payment).toMatchObject({ amount: 20, type: PaymentType.OneTime });
      await waitForEmailSubject(email, PAID_SUBJECT);

      expect(await getCustomerPaymentMethods(customerId!)).toEqual([]);
      expect(await getCustomerCity(customerId!)).toBeNull();
      const contribution = await getContribution(contactId);
      expect(contribution).toMatchObject({
        type: ContributionType.None,
        membershipStatus: MembershipStatus.None,
      });
      expect(contribution.paymentSource).toBeUndefined();
    });

    it('reports a declined payment and leaves only the customer', async () => {
      const { contactId, email } = await createContact();

      await expect(
        createPaymentWithToken(
          contactId,
          20,
          await createPaymentToken('pm_card_chargeDeclined')
        )
      ).rejects.toMatchObject({
        code: ApiErrorCode.PAYMENT_FAILED,
        subCode: 'generic_decline',
      });

      const { customerId, method, mandateId } =
        await getContributionRow(contactId);
      onTestFinished(() => deleteCustomer(customerId!));
      expect(customerId).toMatch(/^cus_/);
      expect(method).toBeNull();
      expect(mandateId).toBeNull();

      const [payment] = await waitForPayments(contactId, [
        PaymentStatus.Failed,
      ]);
      expect(payment).toMatchObject({ amount: 20, type: PaymentType.OneTime });
      expect(await getCustomerPaymentMethods(customerId!)).toEqual([]);

      // The failure is recorded twice, by two events
      await waitFor('the failure to be recorded twice', async () => {
        const { items } = await client.contact.listActivity(contactId);
        return (
          items.filter(
            (event) =>
              event.eventType === ActivityEventType.ContactPaymentFailed
          ).length === 2
        );
      });

      // The member has seen the payment fail, so no email tells them
      expect(
        (await getEmails(email)).map((sent) => sent.subject)
      ).not.toContain(FAILED_SUBJECT);
    });

    it('tells the member by email when a payment fails after it was accepted', async () => {
      const { contactId, email } = await createClockContact();

      // A direct debit is only refused after the request has ended
      await createPaymentWithToken(
        contactId,
        20,
        await createConfirmationToken(
          {
            type: 'sepa_debit',
            sepa_debit: { iban: SEPA_IBAN.failed },
            billing_details: { name: 'Test Donor', email },
          },
          {},
          false
        ),
        PaymentMethod.StripeSEPA
      );

      const [payment] = await waitForPayments(contactId, [
        PaymentStatus.Failed,
      ]);
      expect(payment).toMatchObject({ amount: 20, type: PaymentType.OneTime });
      await waitForEmailSubject(email, FAILED_SUBJECT);
    });

    it('offers the authentication, and cancels the payment if it never happens', async () => {
      const { contactId, customerId, email } = await createClockContact();

      await expect(
        createPaymentWithToken(
          contactId,
          20,
          await createPaymentToken('pm_card_authenticationRequired')
        )
      ).rejects.toMatchObject({
        code: ApiErrorCode.PAYMENT_REQUIRES_ACTION,
        clientSecret: expect.stringMatching(/^pi_.+_secret_/),
      });

      const [payment] = await waitForPayments(contactId, [
        PaymentStatus.Pending,
      ]);
      expect(payment).toMatchObject({ amount: 20, type: PaymentType.OneTime });
      expect(await getCustomerPaymentMethods(customerId)).toEqual([]);
      // The nightly clean finds the payment by its flow
      expect(await getFlowIds(payment.id)).toHaveLength(1);

      // A payment started today is left alone
      await cleanDatabase();
      await waitForPayments(contactId, [PaymentStatus.Pending]);
      expect(await getFlowIds(payment.id)).toHaveLength(1);

      await db
        .getRepository(PaymentFlow)
        .update(
          { paymentFlowId: payment.id },
          { date: new Date(Date.now() - 48 * 60 * 60 * 1000) }
        );
      await cleanDatabase();

      await waitForPayments(contactId, [PaymentStatus.Cancelled]);
      await waitForEmailSubject(email, FAILED_SUBJECT);
      expect(await getFlowIds(payment.id)).toEqual([]);

      // The payment never failed, it was given up
      const { items } = await client.contact.listActivity(contactId);
      expect(
        items.filter(
          (event) => event.eventType === ActivityEventType.ContactPaymentFailed
        )
      ).toEqual([]);
    });

    it('lets a token pay once only', async () => {
      const { contactId } = await createClockContact();
      const token = await createPaymentToken('pm_card_visa');
      await createPaymentWithToken(contactId, 20, token);

      await expect(
        createPaymentWithToken(contactId, 20, token)
      ).rejects.toMatchObject({
        code: ApiErrorCode.PAYMENT_FAILED,
        subCode: 'confirmation_token_used',
      });

      await waitForPayments(contactId, [PaymentStatus.Successful]);
    });

    it('rejects a payment object that does not fit, before anything is charged', async () => {
      const { contactId, customerId } = await createClockContact();

      // A token that saves the card
      await expect(
        createPaymentWithToken(
          contactId,
          20,
          await createConfirmationToken('pm_card_visa')
        )
      ).rejects.toMatchObject({ code: ApiErrorCode.BAD_REQUEST });

      // A payment object of a provider that takes no one-time payments
      await expect(
        client.contact.payment.create(contactId, {
          amount: 20,
          payFee: false,
          payment: { method: PaymentMethod.Manual },
        })
      ).rejects.toMatchObject({ code: ApiErrorCode.BAD_REQUEST });

      // A payment object along with the start of a payment flow
      await expect(
        client.contact.payment.fetch.post(`/${contactId}/payment`, {
          amount: 20,
          payFee: false,
          payment: {
            method: PaymentMethod.StripeCard,
            token: await createPaymentToken('pm_card_visa'),
          },
          paymentMethod: PaymentMethod.StripeCard,
          completeUrl: client.signup.completeUrl,
        })
      ).rejects.toMatchObject({ code: ApiErrorCode.BAD_REQUEST });

      expect((await client.contact.payment.list(contactId)).items).toEqual([]);
      expect(await getCustomerPaymentMethods(customerId)).toEqual([]);
    });

    it('charges a contributor once without touching their contribution', async () => {
      const { contactId, customerId, contribution } = await createContributor(
        5,
        ContributionPeriod.Monthly
      );
      const before = await getContributionRow(contactId);

      await createPaymentWithToken(
        contactId,
        20,
        await createPaymentToken('pm_card_mastercard')
      );

      const payments = await waitForPayments(contactId, [
        PaymentStatus.Successful,
        PaymentStatus.Successful,
      ]);
      expect(
        payments.find((p) => p.type === PaymentType.OneTime)
      ).toMatchObject({ amount: 20 });

      // The card that pays the contribution stays the only one
      expect(await getCustomerPaymentMethods(customerId)).toEqual([
        before.mandateId,
      ]);
      expect(await getContributionRow(contactId)).toEqual(before);
      expect(await getContribution(contactId)).toEqual(contribution);
    });

    it('charges a member whose contribution another provider collects', async () => {
      const { contactId } = await createClockContact(0, {
        roles: [{ type: 'member' }],
        contribution: {
          provider: PaymentProviderName.GoCardless,
          period: ContributionPeriod.Monthly,
          monthlyAmount: 5,
          payFee: false,
        },
      });
      // The factory writes no subscription, and deleting the contact would
      // try to cancel this one at GoCardless
      const contributions = seed.db.getRepository(ContactContribution);
      await contributions.update(contactId, { subscriptionId: 'SB_TEST' });
      onTestFinished(async () => {
        await contributions.update(contactId, { subscriptionId: null });
      });
      const before = await getContributionRow(contactId);

      await createPaymentWithToken(
        contactId,
        20,
        await createPaymentToken('pm_card_visa')
      );

      const [payment] = await waitForPayments(contactId, [
        PaymentStatus.Successful,
      ]);
      expect(payment).toMatchObject({ amount: 20, type: PaymentType.OneTime });
      expect(await getContributionRow(contactId)).toEqual(before);
    });
  }
);
