import type { ContributionPeriod } from '@beabee/beabee-common';

/** The body of a request that starts or changes a contribution */
export interface ContributionForm {
  amount: number;
  period: ContributionPeriod;
  payFee?: boolean;
  prorate?: boolean;
}
