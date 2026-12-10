import type { PaymentMethod } from '../data/index.js';

/** How a contribution an admin records by hand is paid */
export interface ManualPaymentData {
  method: PaymentMethod.Manual;
  source?: string;
  reference?: string;
}
