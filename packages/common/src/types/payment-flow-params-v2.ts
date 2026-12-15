import type { PaymentMethod } from '../data/index.js';

/** The member sets up a direct debit on GoCardless's pages */
export interface PaymentFlowParamsV2GoCardless {
  method: PaymentMethod.GoCardlessDirectDebit;
  /** Where GoCardless sends the member back to */
  returnUrl: string;
}

/** An admin records by hand how a contribution is paid */
export interface PaymentFlowParamsV2Manual {
  method: PaymentMethod.Manual;
  source?: string;
  reference?: string;
}

/** The member has set the payment up in the browser with Stripe */
export interface PaymentFlowParamsV2Stripe {
  method:
    | PaymentMethod.StripeCard
    | PaymentMethod.StripeSEPA
    | PaymentMethod.StripePayPal;
  /** The ID of the confirmation token Stripe created for the payment */
  token: string;
  vatNumber?: string;
}

/** How a contribution or a payment is paid, as a request names it */
export type PaymentFlowParamsV2 =
  | PaymentFlowParamsV2GoCardless
  | PaymentFlowParamsV2Manual
  | PaymentFlowParamsV2Stripe;
