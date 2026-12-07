import type { UpdateContributionResult } from './update-contribution-result.js';

/** How a payment went that was started or completed for a contact */
export type PaymentOutcome =
  | { status: 'done'; result?: UpdateContributionResult }
  | { status: 'redirect'; redirectUrl: string }
  | { status: 'requires-action'; clientSecret: string };
