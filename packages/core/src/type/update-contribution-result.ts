import { UpdateContributionForm } from './update-contribution-form.js';

export interface UpdateContributionResult {
  startNow: boolean;
  /** When the membership the contribution pays for expires, if it pays for one */
  expiryDate?: Date;
  form: UpdateContributionForm;
  /** Set when the first payment still needs the member's authentication */
  clientSecret?: string;
}
