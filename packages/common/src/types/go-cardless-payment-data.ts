import type { PaymentMethod } from '../data/index.js';

/** A payment the member sets up on GoCardless's pages */
export interface GoCardlessPaymentData {
  method: PaymentMethod.GoCardlessDirectDebit;
  /** Where GoCardless sends the member back to */
  returnUrl: string;
}
