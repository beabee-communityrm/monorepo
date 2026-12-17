import {
  ContributionPeriod,
  ContributionType,
  MembershipStatus,
  PaymentFlowParams,
  PaymentFlowParamsV2,
  PaymentFlowParamsV2Stripe,
  PaymentMethod,
  calcPaymentFee,
  getActualAmount,
} from '@beabee/beabee-common';

import { addMonths } from 'date-fns/addMonths';
import { getYear } from 'date-fns/getYear';
import { setYear } from 'date-fns/setYear';
import { sub } from 'date-fns/sub';
import { createHash } from 'node:crypto';

import config from '#config/config';
import {
  Contact,
  ContactContribution,
  ContactPaymentAccount,
  PaymentFlow,
} from '#models/index';
import { PaymentFlowForm, UpdateContributionForm } from '#type/index';
import { PaymentProviderName } from '#type/payment-provider-name';

/**
 * Whether the params of a stored payment flow are PaymentFlowServiceV2's.
 * Both services keep their flows in the same table: V2 params name a method,
 * PaymentFlowService's a paymentMethod
 *
 * @param params The params of a stored payment flow
 */
export function isPaymentFlowParamsV2(
  params: PaymentFlowParams | PaymentFlowParamsV2
): params is PaymentFlowParamsV2 {
  return 'method' in params;
}

/**
 * Whether a stored payment flow is one of PaymentFlowServiceV2, going by its
 * params
 *
 * @param flow A stored payment flow
 */
export function isPaymentFlowV2(
  flow:
    | PaymentFlow<PaymentFlowParams | PaymentFlowParamsV2>
    | PaymentFlow<PaymentFlowParams>
    | PaymentFlow<PaymentFlowParamsV2>
): flow is PaymentFlow<PaymentFlowParamsV2> {
  return isPaymentFlowParamsV2(flow.params);
}

/**
 * Whether the params of a V2 payment flow are Stripe's, which carry the
 * confirmation token the member's browser created
 *
 * @param params The params of a V2 payment flow
 */
export function isPaymentFlowParamsV2Stripe(
  params: PaymentFlowParamsV2
): params is PaymentFlowParamsV2Stripe {
  return 'token' in params;
}

/**
 * Get the provider that handles a payment method
 *
 * @param method The payment method
 * @returns The provider
 */
export function getPaymentProviderName(
  method: PaymentMethod
): PaymentProviderName {
  switch (method) {
    case PaymentMethod.GoCardlessDirectDebit:
      return PaymentProviderName.GoCardless;
    case PaymentMethod.Manual:
      return PaymentProviderName.Manual;
    default:
      return PaymentProviderName.Stripe;
  }
}

/**
 * Get the ID of the payment flow a token starts. A token always gives the
 * same ID, so the flow of a second payment with it can't be stored
 *
 * @param token The token
 * @returns The ID, in the form of a UUID
 */
export function getTokenFlowId(token: string): string {
  const hash = createHash('sha256').update(token).digest('hex');
  return [
    hash.slice(0, 8),
    hash.slice(8, 12),
    hash.slice(12, 16),
    hash.slice(16, 20),
    hash.slice(20, 32),
  ].join('-');
}

/**
 * Get the subscription that collects a contact's contribution through an
 * account. A subscription belongs to the provider that collects the
 * contribution, the contact's other accounts have none
 *
 * @param account The account, with its contact
 * @returns The subscription ID, if the account has one
 */
export function getAccountSubscriptionId(
  account: ContactPaymentAccount
): string | null {
  const contribution = account.contact.contribution;
  return contribution.provider === account.provider
    ? contribution.subscriptionId
    : null;
}

/**
 * Calculate the equivalent monthly amount from a given amount and period
 *
 * @param amount The amount
 * @param period The period
 * @returns The equivalent monthly amount
 */
export function getMonthlyAmount(
  amount: number,
  period: ContributionPeriod
): number {
  return period === ContributionPeriod.Annually ? amount / 12 : amount;
}

/**
 * Calculate the amount to charge including the payment fee if applicable
 *
 * @param form The payment form
 * @param paymentMethod The payment method
 * @returns The chargeable amount in cents
 */
export function getChargeableAmount(
  form: PaymentFlowForm | UpdateContributionForm,
  paymentMethod: PaymentMethod,
  country = config.stripe.country
): number {
  // TODO: Remove once we've refactored UpdateContributionForm
  if ('action' in form && form.action === 'update-payment-method') {
    throw new Error(
      'Cannot calculate chargeable amount for payment method update'
    );
  }

  const amount =
    'action' in form && form.action === 'create-one-time-payment'
      ? form.amount
      : getActualAmount(form.monthlyAmount, form.period);

  const period =
    'action' in form && form.action === 'create-one-time-payment'
      ? ('one-time' as const)
      : form.period;

  const fee = form.payFee
    ? calcPaymentFee({ amount, period, paymentMethod }, country)
    : 0;
  return Math.round((amount + fee) * 100);
}

/**
 * Get the state of a contact's membership. A cancelled contribution leaves
 * an active membership to expire
 *
 * @param contact The contact
 * @param contribution The contact's contribution
 * @returns The membership status
 */
export function getMembershipStatus(
  contact: Contact,
  contribution: ContactContribution
): MembershipStatus {
  return contact.membership
    ? contact.membership.isActive
      ? contribution.cancelledAt
        ? MembershipStatus.Expiring
        : MembershipStatus.Active
      : MembershipStatus.Expired
    : MembershipStatus.None;
}

/**
 * Calculate the contact's membership renewal date based on their membership
 * expiry date or start date if they are a non-expiring member
 *
 * @param contact The contact to calculate for
 * @param contribution The contact's contribution
 * @returns The renewal date or undefined if they are not a member
 */
export function calcRenewalDate(
  contact: Contact,
  contribution: ContactContribution,
  now?: Date
): Date | undefined {
  if (
    !contact.membership?.isActive ||
    contribution.type === ContributionType.None
  ) {
    return;
  }

  now = now || new Date();

  let renewalDate: Date;

  if (contact.membership.dateExpires) {
    // Simple case, use their expiry date
    renewalDate = sub(contact.membership.dateExpires, config.gracePeriod);
  } else if (contribution.period === ContributionPeriod.Annually) {
    // Annual contribution, calculate based on their start date
    const thisYear = getYear(now);
    // Find the next time their renewal occurs (either later this year or next year)
    const startDate = setYear(contact.membership.dateAdded, thisYear);
    renewalDate =
      startDate <= now ? setYear(startDate, thisYear + 1) : startDate;
  } else {
    // Monthly contribution, give them a 1 month grace period
    renewalDate = addMonths(now, 1);
  }

  // Ensure date is no more than 1 period away from now, this could happen if
  // manual contributors had their expiry date set arbritarily in the future
  const maxDate = addMonths(
    now,
    contribution.period === ContributionPeriod.Annually ? 12 : 1
  );
  return renewalDate > maxDate ? maxDate : renewalDate;
}
