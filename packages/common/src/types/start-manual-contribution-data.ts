import type { ContributionPeriod } from '../data/index.js';
import type { ManualPaymentData } from './index.js';

/** A manual contribution. The amount and period are only stored together */
export interface StartManualContributionData {
  amount?: number;
  period?: ContributionPeriod;
  payment: ManualPaymentData;
}
