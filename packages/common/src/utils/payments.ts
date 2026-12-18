import {
  ContributionPeriod,
  PaymentMethod,
  stripePaymentMethods,
} from '../data/index.js';
import type {
  Feeable,
  PaymentPeriod,
  StripeFeeCountry,
  StripePaymentMethod,
} from '../types/index.js';

const stripeFees = {
  gb: {
    [PaymentMethod.StripeCard]: (amount: number) => 0.2 + 0.015 * amount,
    [PaymentMethod.StripeSEPA]: () => 0.3,
    [PaymentMethod.StripeBACS]: (amount: number) =>
      Math.min(2, Math.max(0.2, 0.01 * amount)),
    [PaymentMethod.StripePayPal]: (amount: number) => 0.1 + 0.02 * amount,
    [PaymentMethod.StripeIdeal]: () => 0.3, // Becomes a SEPA so same fee
  },
  eu: {
    [PaymentMethod.StripeCard]: (amount: number) => 0.25 + 0.015 * amount,
    [PaymentMethod.StripeSEPA]: () => 0.35,
    [PaymentMethod.StripeBACS]: () => 0, // Not available
    [PaymentMethod.StripePayPal]: (amount: number) => 0.1 + 0.02 * amount,
    [PaymentMethod.StripeIdeal]: () => 0.35, // Becomes a SEPA so same fee
  },
  ca: {
    [PaymentMethod.StripeCard]: (amount: number) => 0.3 + 0.029 * amount,
    [PaymentMethod.StripeSEPA]: () => 0, // Not available
    [PaymentMethod.StripeBACS]: () => 0, // Not available
    [PaymentMethod.StripePayPal]: () => 0, // Not available
    [PaymentMethod.StripeIdeal]: () => 0, // Not available
  },
} as const;

const gcFee = (amount: number) => 0.2 + amount * 0.01;

export function calcPaymentFee(
  feeable: Feeable,
  country: StripeFeeCountry
): number {
  // Nothing is collected for a manual payment
  if (feeable.paymentMethod === PaymentMethod.Manual) {
    return 0;
  }

  const feeFn =
    feeable.paymentMethod === PaymentMethod.GoCardlessDirectDebit
      ? gcFee
      : stripeFees[country][feeable.paymentMethod];

  if (!feeFn) {
    const error = new Error(
      `No fee function found for "${feeable.paymentMethod}" in "${country}". Please check that the payment methods have been configured correctly.`
    );
    console.error(error);
    return 0;
  }

  return feeable.period === ContributionPeriod.Annually
    ? 0
    : feeFn(feeable.amount);
}

/**
 * Calculate the actual amount to charge based on the monthly amount and period
 *
 * @param monthlyAmount The monthly amount
 * @param period The period
 * @returns The actual amount
 */
export function getActualAmount(
  monthlyAmount: number,
  period: PaymentPeriod
): number {
  // TODO: fix this properly
  return Math.round(
    monthlyAmount * (period === ContributionPeriod.Annually ? 12 : 1)
  );
}

/**
 * Whether a payment method is one that Stripe takes
 *
 * @param method The payment method
 */
export function isStripePaymentMethod(
  method: PaymentMethod
): method is StripePaymentMethod {
  return stripePaymentMethods.some((stripeMethod) => stripeMethod === method);
}

/**
 * Convert a payment method to a Stripe payment type.
 *
 * @param method The payment method
 * @returns The Stripe payment type
 */
export function paymentMethodToStripeType(
  method: PaymentMethod
): 'card' | 'sepa_debit' | 'bacs_debit' | 'paypal' | 'ideal' {
  switch (method) {
    case PaymentMethod.StripeCard:
      return 'card';
    case PaymentMethod.StripeSEPA:
      return 'sepa_debit';
    case PaymentMethod.StripeBACS:
      return 'bacs_debit';
    case PaymentMethod.StripePayPal:
      return 'paypal';
    case PaymentMethod.StripeIdeal:
      return 'ideal';
    case PaymentMethod.GoCardlessDirectDebit:
      return 'bacs_debit';
    case PaymentMethod.Manual:
      throw new Error('A manual payment has no Stripe payment type');
  }
}
