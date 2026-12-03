import type { ContributionPeriod } from '@beabee/beabee-common';

/** A manual contribution as an admin sets it */
export interface ManualContributionForm {
  /** Only stored together with the period */
  monthlyAmount?: number;
  period?: ContributionPeriod;
  source?: string;
  reference?: string;
}
