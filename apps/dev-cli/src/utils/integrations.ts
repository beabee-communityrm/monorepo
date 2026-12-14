import type { Integration } from '../types/index.ts';

export const INTEGRATIONS: Record<string, Integration> = {
  maptiler: {},
  captchafox: {},
  gocardless: {
    set: { BEABEE_GOCARDLESS_SANDBOX: 'true' },
    paymentMethods: ['gc_direct-debit'],
  },
  // Each stack's listener also receives the events of other stacks on the
  // same Stripe account
  stripe: {
    profile: 'stripe',
    paymentMethods: ['s_card', 's_sepa', 's_bacs', 's_paypal'],
  },
  sendgrid: {
    // Test mode validates every email without delivering it
    set: {
      BEABEE_EMAIL_PROVIDER: 'sendgrid',
      BEABEE_EMAIL_SETTINGS_TESTMODE: 'true',
    },
  },
};

/** The integrations named in a list like `maptiler,sendgrid`; `none` names none */
export function parseIntegrations(list: string): string[] {
  const names = list
    .split(',')
    .map((name) => name.trim())
    .filter((name) => name && name !== 'none');
  const unknown = names.filter((name) => !Object.hasOwn(INTEGRATIONS, name));
  if (unknown.length) {
    throw new Error(
      `Unknown integrations: ${unknown.join(', ')}. Available: ${Object.keys(INTEGRATIONS).join(', ')}`
    );
  }
  return names;
}
