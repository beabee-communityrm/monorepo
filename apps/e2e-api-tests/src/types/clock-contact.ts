import type { ContactContributionData } from '@beabee/beabee-common';

/** A contact whose Stripe customer follows a test clock */
export interface ClockContact {
  contactId: string;
  clockId: string;
  customerId: string;
  email: string;
}

/** A clock contact with a card contribution, as it was when it started */
export interface ClockContributor extends ClockContact {
  contribution: ContactContributionData;
}
