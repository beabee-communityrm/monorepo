import type { ContributionPeriod } from '../data/index.js';
import type { PaymentFlowParamsV2 } from './index.js';

/** A contribution to start, with how it is paid */
export interface StartContributionV2Data {
  amount: number;
  period: ContributionPeriod;
  /** Required unless the payment is one only an admin may record */
  payFee?: boolean;
  payment: PaymentFlowParamsV2;
}
