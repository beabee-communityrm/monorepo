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
import { SignupFlow } from '@beabee/test-utils/database';
import { api } from '@beabee/test-utils/test-data';

import { describe, expect, it, onTestFinished } from 'vitest';

import { db } from '#utils/database.ts';
import { waitForEmailSubject, waitForLinkId } from '#utils/mail.ts';
import {
  apiHost,
  client,
  getContribution,
  getContributionRow,
  waitForPayments,
} from '#utils/stripe-contact.ts';
import {
  confirmSetupIntent,
  getPaymentMethodCustomer,
  getSetupIntentPaymentMethod,
  hasStripeKey,
} from '#utils/stripe.ts';

// A new contact and their Stripe customer are created in one request, so
// these contacts can't follow a test clock
const guest = new BeabeeClient({ host: apiHost, path: api.path });

const completeUrl = guest.signup.completeUrl;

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

describe.skipIf(!hasStripeKey)(
  'Stripe signup (needs BEABEE_STRIPE_SECRETKEY)',
  () => {
    it('creates and charges a contributor when their email is confirmed', async () => {
      const email = `stripe-signup-${Date.now()}@example.com`;

      const flow = await guest.signup.start({
        email,
        contribution: {
          amount: 5,
          period: ContributionPeriod.Monthly,
          payFee: false,
          prorate: false,
          paymentMethod: PaymentMethod.StripeCard,
          completeUrl,
        },
      });
      await guest.signup.complete({
        paymentFlowId: await confirmSetupIntent(
          flow!.clientSecret!,
          'pm_card_visa'
        ),
        firstname: 'Test',
        lastname: 'Signup',
      });

      // Nothing exists until the email address is confirmed
      await waitForEmailSubject(email, 'Please confirm your email address');
      expect(await findContact(email)).toBeUndefined();

      const result = await guest.signup.confirmEmail(
        await waitForLinkId(email, '/join/confirm-email/')
      );
      expect(result.paymentClientSecret).toBeUndefined();

      const contact = await findContact(email);
      onTestFinished(() => client.contact.delete(contact!.id));

      expect(contact).toMatchObject({ firstname: 'Test', lastname: 'Signup' });
      expect(contact!.roles).toMatchObject([{ role: 'member' }]);
      expect(await getContribution(contact!.id)).toMatchObject({
        type: ContributionType.Automatic,
        amount: 5,
        period: ContributionPeriod.Monthly,
        membershipStatus: MembershipStatus.Active,
        paymentSource: { method: PaymentMethod.StripeCard, last4: '4242' },
      });

      const [payment] = await waitForPayments(contact!.id, [
        PaymentStatus.Successful,
      ]);
      expect(payment).toMatchObject({
        amount: 5,
        type: PaymentType.Recurring,
      });
    });

    it('rejects a confirmation whose first payment is declined', async () => {
      const email = `stripe-signup-${Date.now()}@example.com`;

      const flow = await guest.signup.start({
        email,
        contribution: {
          amount: 5,
          period: ContributionPeriod.Monthly,
          payFee: false,
          prorate: false,
          paymentMethod: PaymentMethod.StripeCard,
          completeUrl,
        },
      });
      // The card can be saved but every charge on it is declined
      await guest.signup.complete({
        paymentFlowId: await confirmSetupIntent(
          flow!.clientSecret!,
          'pm_card_chargeCustomerFail'
        ),
        firstname: 'Test',
        lastname: 'Signup',
      });
      await waitForEmailSubject(email, 'Please confirm your email address');

      const signupFlow = await db
        .getRepository(SignupFlow)
        .findOneByOrFail({ email });
      await expect(
        guest.signup.confirmEmail(signupFlow.id)
      ).rejects.toMatchObject({
        code: ApiErrorCode.PAYMENT_FAILED,
        subCode: 'generic_decline',
      });

      // The contact exists and keeps the card, without a contribution
      const contact = await findContact(email);
      onTestFinished(() => client.contact.delete(contact!.id));

      expect(contact!.roles).toEqual([]);
      expect(await getContributionRow(contact!.id)).toMatchObject({
        method: PaymentMethod.StripeCard,
        mandateId: expect.stringMatching(/^pm_/),
        subscriptionId: null,
      });
      expect(await getContribution(contact!.id)).toMatchObject({
        type: ContributionType.None,
        membershipStatus: MembershipStatus.None,
      });
    });

    it('creates nothing when the card setup is unfinished at confirmation', async () => {
      const email = `stripe-signup-${Date.now()}@example.com`;

      const flow = await guest.signup.start({
        email,
        contribution: {
          amount: 5,
          period: ContributionPeriod.Monthly,
          payFee: false,
          prorate: false,
          paymentMethod: PaymentMethod.StripeCard,
          completeUrl,
        },
      });
      // Only a browser can authenticate the card, so its setup intent stays
      // unfinished
      const setupIntentId = await confirmSetupIntent(
        flow!.clientSecret!,
        'pm_card_authenticationRequired'
      );
      await guest.signup.complete({
        paymentFlowId: setupIntentId,
        firstname: 'Test',
        lastname: 'Signup',
      });
      await waitForEmailSubject(email, 'Please confirm your email address');

      const signupFlow = await db
        .getRepository(SignupFlow)
        .findOneByOrFail({ email });
      await expect(
        guest.signup.confirmEmail(signupFlow.id)
      ).rejects.toMatchObject({
        code: ApiErrorCode.PAYMENT_FAILED,
        subCode: 'requires_action',
      });

      expect(await findContact(email)).toBeUndefined();
      expect(
        await getPaymentMethodCustomer(
          await getSetupIntentPaymentMethod(setupIntentId)
        )
      ).toBeNull();
    });

    it('creates and charges a one-time donor before their email is confirmed', async () => {
      const email = `stripe-signup-${Date.now()}@example.com`;

      const flow = await guest.signup.start({
        email,
        oneTimePayment: {
          amount: 20,
          payFee: false,
          paymentMethod: PaymentMethod.StripeCard,
          completeUrl,
        },
      });
      await guest.signup.complete({
        paymentFlowId: await confirmSetupIntent(
          flow!.clientSecret!,
          'pm_card_visa'
        ),
        firstname: 'Test',
        lastname: 'Donor',
      });

      const contact = await findContact(email);
      onTestFinished(() => client.contact.delete(contact!.id));
      const { customerId, method } = await getContributionRow(contact!.id);

      expect(contact).toMatchObject({ firstname: 'Test', lastname: 'Donor' });
      expect(contact!.roles).toEqual([]);
      expect(method).toBeNull();
      expect(await getContribution(contact!.id)).toMatchObject({
        type: ContributionType.None,
        membershipStatus: MembershipStatus.None,
      });

      const [payment] = await waitForPayments(contact!.id, [
        PaymentStatus.Successful,
      ]);
      expect(payment).toMatchObject({ amount: 20, type: PaymentType.OneTime });
    });
  }
);
