import { PaymentMethod } from './payment-method.js';

/** The payment methods that Stripe takes */
export const stripePaymentMethods = [
  PaymentMethod.StripeCard,
  PaymentMethod.StripeSEPA,
  PaymentMethod.StripeBACS,
  PaymentMethod.StripePayPal,
  PaymentMethod.StripeIdeal,
] as const;
