import type {
  ContactContribution,
  ContactPaymentAccount,
} from '@beabee/core/models';

/**
 * A contact's contribution, with the method, customer and mandate of their
 * Stripe account
 */
export type ContributionRow = ContactContribution &
  Pick<ContactPaymentAccount, 'method' | 'customerId' | 'mandateId'>;
