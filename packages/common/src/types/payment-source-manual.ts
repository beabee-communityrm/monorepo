import type { PaymentMethod } from '../data/index.js';
import type { PaymentSourceBase } from './index.js';

export interface PaymentSourceManual extends PaymentSourceBase {
  method: PaymentMethod.Manual;
  source?: string;
  reference?: string;
}
