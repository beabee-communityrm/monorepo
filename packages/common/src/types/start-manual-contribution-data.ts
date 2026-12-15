import type { ContributionPeriod } from '../data/index.js';
import type { PaymentFlowParamsV2Manual } from './index.js';

/** A manual contribution */
export interface StartManualContributionData {
  amount: number;
  period: ContributionPeriod;
  payment: PaymentFlowParamsV2Manual;
}
