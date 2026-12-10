import type { GoCardlessPaymentData, ManualPaymentData } from './index.js';

/** How a contribution or a payment is paid, as a request names it */
export type PaymentInput = GoCardlessPaymentData | ManualPaymentData;
