import { MembershipStatus, PaymentStatus } from '@beabee/beabee-common';
import { waitFor } from '@beabee/test-utils';

import { describe, expect, it } from 'vitest';

import {
  client,
  createDirectDebitContributor,
  getContribution,
  replaceBankAccount,
  waitForPayments,
} from '#utils/stripe-contact.ts';
import {
  DAY,
  SEPA_IBAN,
  advanceTestClock,
  hasStripeKey,
} from '#utils/stripe.ts';

// Stripe settles the slow bank account in real time, so this test is in a
// file of its own and does not hold up the other direct debit tests
describe.skipIf(!hasStripeKey)(
  'Stripe direct debit renewal (needs BEABEE_STRIPE_SECRETKEY)',
  () => {
    it(
      'extends the membership only once a renewal is paid',
      { timeout: 600000 },
      async () => {
        const contributor = await createDirectDebitContributor(SEPA_IBAN.paid);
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
  }
);
