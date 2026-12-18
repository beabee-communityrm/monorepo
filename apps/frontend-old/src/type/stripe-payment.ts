import type { StripePaymentMethod } from '@beabee/beabee-common';

/**
 * A payment as StripePaymentForm hands it over: the confirmation token of
 * the details the member entered, with what the form asked them besides
 */
export interface StripePayment {
  method: StripePaymentMethod;
  /** The ID of the confirmation token */
  token: string;
  firstName?: string;
  lastName?: string;
  vatNumber?: string;
}
