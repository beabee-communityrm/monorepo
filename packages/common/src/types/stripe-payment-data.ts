import type { PaymentMethod } from '../data/index.js';

/** A payment the member has set up in the browser with Stripe */
export interface StripePaymentData {
  method:
    | PaymentMethod.StripeCard
    | PaymentMethod.StripeSEPA
    | PaymentMethod.StripePayPal;
  /** The ID of the confirmation token Stripe created for the payment */
  token: string;
  vatNumber?: string;
}
