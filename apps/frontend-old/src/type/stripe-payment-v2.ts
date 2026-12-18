import type { PaymentFlowParamsV2Stripe } from '@beabee/beabee-common';

/**
 * A payment as StripePaymentFormV2 hands it over: the confirmation token of
 * the details the member entered, with what the form asked them besides
 */
export interface StripePaymentV2 {
  method: PaymentFlowParamsV2Stripe['method'];
  /** The ID of the confirmation token */
  token: string;
  firstName?: string;
  lastName?: string;
  vatNumber?: string;
}
