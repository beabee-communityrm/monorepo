import type Stripe from 'stripe';

type PaymentMethodData =
  Stripe.TestHelpers.ConfirmationTokenCreateParams.PaymentMethodData;

/**
 * The details of the payment method a test confirmation token is created
 * for. Stripe also takes a card, which the SDK's type leaves out
 */
export type TokenPaymentMethod =
  | PaymentMethodData
  | (Omit<PaymentMethodData, 'type'> & {
      type: 'card';
      card: { token: string };
    });
