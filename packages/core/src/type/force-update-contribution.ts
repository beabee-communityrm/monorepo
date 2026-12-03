import type {
  ContributionPeriod,
  ContributionType,
} from '@beabee/beabee-common';

/** A manual contribution, or none, as an admin sets it */
export interface ForceUpdateContribution {
  type: ContributionType.Manual | ContributionType.None;
  period?: ContributionPeriod;
  amount?: number;
  source?: string;
  reference?: string;
}
