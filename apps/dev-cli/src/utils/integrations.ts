import type { Integration } from '../types/index.ts';

export const INTEGRATIONS: Record<string, Integration> = {
  maptiler: { required: ['BEABEE_MAPTILER_KEY'] },
  captchafox: {
    required: ['BEABEE_CAPTCHAFOX_KEY', 'BEABEE_CAPTCHAFOX_SECRET'],
  },
  gocardless: {
    required: ['BEABEE_GOCARDLESS_ACCESSTOKEN'],
    set: { BEABEE_GOCARDLESS_SANDBOX: 'true' },
    paymentMethods: ['gc_direct-debit'],
  },
  sendgrid: {
    required: ['BEABEE_EMAIL_SETTINGS_APIKEY'],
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
