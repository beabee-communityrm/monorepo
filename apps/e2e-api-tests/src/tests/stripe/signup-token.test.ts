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
import { BeabeeClient } from '@beabee/client';
import { PaymentFlow, SignupFlow } from '@beabee/test-utils/database';
import { api } from '@beabee/test-utils/test-data';

import { describe, expect, it, onTestFinished } from 'vitest';

import { db } from '#utils/database.ts';
import { getEmails, waitForEmailSubject, waitForLinkId } from '#utils/mail.ts';
import {
  apiHost,
  client,
  getContribution,
  getContributionRow,
  waitForPayments,
} from '#utils/stripe-contact.ts';
import {
  createConfirmationToken,
  getCustomerPaymentMethods,
  getSubscriptionStatus,
  hasStripeKey,
} from '#utils/stripe.ts';

// A new contact and their Stripe customer are created in one request, so
// these contacts can't follow a test clock
const guest = new BeabeeClient({ host: apiHost, path: api.path });

const CONFIRM_SUBJECT = 'Please confirm your email address';
const SETUP_SUBJECT = 'Do you want to setup an account?';
const DIDNT_START_SUBJECT = 'Your first payment failed';

const HOUR = 60 * 60 * 1000;

function newEmail(): string {
  return `stripe-signup-token-${Date.now()}@example.com`;
}

/**
 * Sign up with a monthly contribution of 5 that a confirmation token pays
 * for
 */
async function startContributionSignup(
  email: string,
  token: string
): Promise<void> {
  await guest.signup.start({
    email,
    firstname: 'Test',
    lastname: 'Signup',
    contribution: {
      amount: 5,
      period: ContributionPeriod.Monthly,
      payFee: false,
      payment: { method: PaymentMethod.StripeCard, token },
    },
  });
}

/** Sign up with a one-time payment of 20 that a confirmation token pays for */
async function startPaymentSignup(email: string, token: string): Promise<void> {
  await guest.signup.start({
    email,
    firstname: 'Test',
    lastname: 'Donor',
    oneTimePayment: {
      amount: 20,
      payFee: false,
      payment: { method: PaymentMethod.StripeCard, token },
    },
  });
}

/**
 * Create a confirmation token as Stripe Elements does for a payment that
 * doesn't save its payment method
 */
async function createPaymentToken(paymentMethod: string): Promise<string> {
  return await createConfirmationToken(paymentMethod, {}, false);
}

async function findContact(email: string) {
  const { items } = await client.contact.list(
    {
      rules: {
        condition: 'AND',
        rules: [{ field: 'email', operator: 'equal', value: [email] }],
      },
    },
    [GetContactWith.Roles]
  );
  return items.at(0);
}

/** Find the contact a signup created, and remove them when the test ends */
async function findSignupContact(email: string) {
  const contact = await findContact(email);
  if (!contact) {
    throw new Error(`No contact has the email address ${email}`);
  }
  onTestFinished(() => client.contact.delete(contact.id));
  return contact;
}

describe.skipIf(!hasStripeKey)(
  'Stripe signup with a confirmation token (needs BEABEE_STRIPE_SECRETKEY)',
  () => {
    it('creates and charges a contributor when their email is confirmed', async () => {
      const email = newEmail();

      await startContributionSignup(
        email,
        await createConfirmationToken('pm_card_visa')
      );

      // Nothing exists until the email address is confirmed
      await waitForEmailSubject(email, CONFIRM_SUBJECT);
      expect(await findContact(email)).toBeUndefined();

      const result = await guest.signup.confirmEmail(
        await waitForLinkId(email, '/join/confirm-email/')
      );
      expect(result.paymentClientSecret).toBeUndefined();
      expect(result.paymentError).toBeUndefined();

      const contact = await findSignupContact(email);
      expect(contact).toMatchObject({ firstname: 'Test', lastname: 'Signup' });
      expect(contact.roles).toMatchObject([{ role: 'member' }]);
      expect(await getContribution(contact.id)).toMatchObject({
        type: ContributionType.Automatic,
        amount: 5,
        period: ContributionPeriod.Monthly,
        membershipStatus: MembershipStatus.Active,
        paymentSource: { method: PaymentMethod.StripeCard, last4: '4242' },
      });

      const [payment] = await waitForPayments(contact.id, [
        PaymentStatus.Successful,
      ]);
      expect(payment).toMatchObject({ amount: 5, type: PaymentType.Recurring });
    });

    it('finishes the signup without the contribution when the first payment is declined', async () => {
      const email = newEmail();

      await startContributionSignup(
        email,
        await createConfirmationToken('pm_card_chargeDeclined')
      );

      const result = await guest.signup.confirmEmail(
        await waitForLinkId(email, '/join/confirm-email/')
      );
      expect(result).toMatchObject({ paymentError: 'failed' });

      // The contact exists, with nothing of the payment but the customer
      const contact = await findSignupContact(email);
      expect(contact.roles).toEqual([]);
      const row = await getContributionRow(contact.id);
      expect(row).toMatchObject({
        customerId: expect.stringMatching(/^cus_/),
        mandateId: null,
        subscriptionId: null,
      });
      expect(await getCustomerPaymentMethods(row.customerId!)).toEqual([]);
      expect(await getContribution(contact.id)).toMatchObject({
        type: ContributionType.None,
        membershipStatus: MembershipStatus.None,
      });

      // They are told, in place of the welcome
      await waitForEmailSubject(email, DIDNT_START_SUBJECT);
      expect((await getEmails(email)).map((sent) => sent.subject)).toEqual([
        CONFIRM_SUBJECT,
        DIDNT_START_SUBJECT,
      ]);
    });

    it('finishes the signup without the contribution when the token was stored for too long', async () => {
      const email = newEmail();

      await startContributionSignup(
        email,
        await createConfirmationToken('pm_card_visa')
      );
      const signupFlowId = await waitForLinkId(email, '/join/confirm-email/');

      const signupFlow = await db
        .getRepository(SignupFlow)
        .findOneByOrFail({ id: signupFlowId });
      await db.getRepository(PaymentFlow).update(signupFlow.paymentFlowId!, {
        date: new Date(Date.now() - 12 * HOUR),
      });

      const result = await guest.signup.confirmEmail(signupFlowId);
      expect(result).toMatchObject({ paymentError: 'expired' });

      // Nothing was started at Stripe
      const contact = await findSignupContact(email);
      expect(contact.roles).toEqual([]);
      expect(await getContributionRow(contact.id)).toMatchObject({
        customerId: null,
        subscriptionId: null,
      });
      await waitForEmailSubject(email, DIDNT_START_SUBJECT);
    });

    it('offers the authentication of the first payment when the email is confirmed', async () => {
      const email = newEmail();

      await startContributionSignup(
        email,
        await createConfirmationToken('pm_card_authenticationRequired')
      );

      const result = await guest.signup.confirmEmail(
        await waitForLinkId(email, '/join/confirm-email/')
      );
      expect(result.paymentClientSecret).toMatch(/^pi_.+_secret_/);
      expect(result.paymentError).toBeUndefined();

      // The contribution has started and waits for its first payment
      const contact = await findSignupContact(email);
      expect(contact.roles).toMatchObject([{ role: 'member' }]);
      const { subscriptionId } = await getContributionRow(contact.id);
      expect(await getSubscriptionStatus(subscriptionId!)).toBe('incomplete');
    });

    it('creates and charges a one-time donor before their email is confirmed', async () => {
      const email = newEmail();

      await startPaymentSignup(email, await createPaymentToken('pm_card_visa'));

      const contact = await findSignupContact(email);
      const { customerId, method } = await getContributionRow(contact.id);

      expect(contact).toMatchObject({ firstname: 'Test', lastname: 'Donor' });
      expect(contact.roles).toEqual([]);
      expect(method).toBeNull();
      expect(await getCustomerPaymentMethods(customerId!)).toEqual([]);

      const [payment] = await waitForPayments(contact.id, [
        PaymentStatus.Successful,
      ]);
      expect(payment).toMatchObject({ amount: 20, type: PaymentType.OneTime });
      await waitForEmailSubject(email, SETUP_SUBJECT);
    });

    it('reports a declined one-time payment and charges the same contact at the next attempt', async () => {
      const email = newEmail();

      await expect(
        startPaymentSignup(
          email,
          await createPaymentToken('pm_card_chargeDeclined')
        )
      ).rejects.toMatchObject({
        code: ApiErrorCode.PAYMENT_FAILED,
        subCode: 'generic_decline',
      });

      const contact = await findSignupContact(email);
      await waitForPayments(contact.id, [PaymentStatus.Failed]);
      // No email asks to set up an account for a payment that failed
      expect(await getEmails(email)).toEqual([]);

      await startPaymentSignup(email, await createPaymentToken('pm_card_visa'));

      expect((await findContact(email))?.id).toBe(contact.id);
      await waitForPayments(contact.id, [
        PaymentStatus.Failed,
        PaymentStatus.Successful,
      ]);
      await waitForEmailSubject(email, SETUP_SUBJECT);
    });

    it('offers the authentication of a one-time payment and sends the email at once', async () => {
      const email = newEmail();

      await expect(
        startPaymentSignup(
          email,
          await createPaymentToken('pm_card_authenticationRequired')
        )
      ).rejects.toMatchObject({
        code: ApiErrorCode.PAYMENT_REQUIRES_ACTION,
        clientSecret: expect.stringMatching(/^pi_.+_secret_/),
      });

      const contact = await findSignupContact(email);
      const [payment] = await waitForPayments(contact.id, [
        PaymentStatus.Pending,
      ]);
      expect(payment).toMatchObject({ amount: 20, type: PaymentType.OneTime });
      await waitForEmailSubject(email, SETUP_SUBJECT);
    });

    it('has nothing to complete for a signup that a token pays for', async () => {
      const email = newEmail();

      await startContributionSignup(
        email,
        await createConfirmationToken('pm_card_visa')
      );
      await waitForEmailSubject(email, CONFIRM_SUBJECT);

      // A stored flow has no ID from a provider to be completed with
      await expect(
        guest.signup.complete({ paymentFlowId: '' })
      ).rejects.toMatchObject({ httpCode: 404 });
      expect(await getEmails(email)).toHaveLength(1);
    });

    it('lets a token start one signup only', async () => {
      const email = newEmail();
      const token = await createConfirmationToken('pm_card_visa');

      await startContributionSignup(email, token);

      await expect(
        startContributionSignup(`second-${email}`, token)
      ).rejects.toMatchObject({
        code: ApiErrorCode.PAYMENT_FAILED,
        subCode: 'confirmation_token_used',
      });
      expect(
        await db
          .getRepository(SignupFlow)
          .existsBy({ email: `second-${email}` })
      ).toBe(false);
    });

    it('rejects a signup whose payment does not fit, before anything is stored', async () => {
      const email = newEmail();
      const contribution = {
        amount: 5,
        period: ContributionPeriod.Monthly,
        payFee: false,
      };

      // A token that doesn't save its payment method can't pay for a
      // contribution
      await expect(
        startContributionSignup(email, await createPaymentToken('pm_card_visa'))
      ).rejects.toMatchObject({ code: ApiErrorCode.BAD_REQUEST });

      // A signup can't wait for a payment that sends the member away
      await expect(
        guest.signup.start({
          email,
          contribution: {
            ...contribution,
            payment: {
              method: PaymentMethod.GoCardlessDirectDebit,
              returnUrl: guest.signup.completeUrl,
            },
          },
        })
      ).rejects.toMatchObject({ httpCode: 400 });

      // The existing payment flow's fields don't go with a payment object.
      // The client has no call for this request, so it is sent raw
      const token = await createConfirmationToken('pm_card_visa');
      await expect(
        guest.signup.fetch.post('', {
          email,
          contribution: {
            ...contribution,
            prorate: false,
            completeUrl: guest.signup.completeUrl,
            payment: { method: PaymentMethod.StripeCard, token },
          },
        })
      ).rejects.toMatchObject({ httpCode: 400 });

      expect(await db.getRepository(SignupFlow).existsBy({ email })).toBe(
        false
      );
      expect(await getEmails(email)).toEqual([]);
    });
  }
);
