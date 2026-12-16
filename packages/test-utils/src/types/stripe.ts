import type {
  ContactContributionData,
  ContributionPeriod,
} from '@beabee/beabee-common';
import type { BeabeeClient } from '@beabee/client';

import type Stripe from 'stripe';

import type { ContactFactoryOptions, Persona, Seeder } from './seed.ts';

/** What the Stripe factories work with */
export interface StripeSeedContext {
  /** A test mode client, from `createStripe` */
  stripe: Stripe;
  /** Acting as an admin, so it may set up any contact's contribution */
  client: BeabeeClient;
  seed: Seeder;
  /** Names the test clocks, so the clocks of a stack or a test run can be found */
  clockName: string;
  /** Called with how to remove each thing created, right after creating it */
  onCleanup?: (cleanup: () => Promise<void>) => void;
  /** Reports progress, such as each persona a scenario creates */
  log?: (message: string) => void;
}

/** A contact whose Stripe customer follows a test clock */
export interface ClockContact {
  contactId: string;
  clockId: string;
  customerId: string;
  email: string;
}

/** A clock contact with a contribution, as it was when it started */
export interface ClockContributor extends ClockContact {
  contribution: ContactContributionData;
}

/** A persona whose contribution Stripe holds */
export interface StripePersona {
  persona: Persona;
  contributor: Omit<StripeContributorOptions, 'contact'>;
}

export interface StripeContributorOptions {
  contact?: ContactFactoryOptions;
  /** Per period, as the join form takes it */
  amount: number;
  period: ContributionPeriod;
  /** A test card's payment method, unless paying by SEPA */
  card?: string;
  /** A test bank account, to pay by SEPA Direct Debit instead of card */
  iban?: string;
  /** How long ago the contribution started; Stripe makes the payments since */
  startedDaysAgo?: number;
  /** How long ago the contributor cancelled, if they did */
  cancelledDaysAgo?: number;
}
