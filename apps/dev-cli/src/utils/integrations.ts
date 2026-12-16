import type {
  Integration,
  IntegrationContext,
  SeededData,
  Stack,
} from '../types/index.ts';
import { setKeycloakPasswords } from './keycloak.ts';
import { findMailchimpMembers } from './mailchimp.ts';
import { compose } from './run.ts';
import { findSalesforceRecords } from './salesforce.ts';
import { findStripeClocks } from './stripe.ts';
import { findZitadelUsers, setZitadelPasswords } from './zitadel.ts';

/** The personas reach the newsletter provider as a signup's contact would */
const pushNewsletter = async (
  { backendCli }: IntegrationContext,
  { personaIds }: SeededData
): Promise<void> => {
  if (personaIds.length) {
    await backendCli(
      'sync',
      'newsletter-service',
      'push',
      '--danger',
      '--contactIds',
      ...personaIds
    );
  }
};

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
    setup: ({ env, backendCli }) =>
      backendCli(
        'setup',
        'integrations',
        'stripe',
        '--danger',
        `--webhook-secret=${env.BEABEE_STRIPE_WEBHOOKSECRET ?? ''}`,
        `--membership-product-id=${env.BEABEE_STRIPE_MEMBERSHIPPRODUCTID ?? ''}`
      ),
    findObjects: findStripeClocks,
  },
  // The API replaces the newsletter groups with the audience's interests when
  // it starts. Mailchimp's webhook needs a public URL, so changes made in
  // Mailchimp don't reach the stack
  mailchimp: {
    set: { BEABEE_NEWSLETTER_PROVIDER: 'mailchimp' },
    seeded: pushNewsletter,
    findObjects: findMailchimpMembers,
  },
  'salesforce-sync': {
    set: { BEABEE_CONTACTSYNC_PROVIDER: 'salesforce' },
    seeded: async ({ backendCli }, { personaIds }) => {
      if (personaIds.length) {
        await backendCli(
          'sync',
          'contact-sync-service',
          'push',
          '--danger',
          '--contactIds',
          ...personaIds
        );
      }
    },
    findObjects: (stack, env) =>
      findSalesforceRecords(stack, env, 'CONTACTSYNC'),
  },
  'salesforce-newsletter': {
    set: { BEABEE_NEWSLETTER_PROVIDER: 'salesforce' },
    seeded: pushNewsletter,
    findObjects: (stack, env) =>
      findSalesforceRecords(stack, env, 'NEWSLETTER'),
  },
  // The bundled Keycloak with the dev clients from
  // packages/docker/keycloak/realm.json. Its own host per stack, as browsers
  // share cookies across ports
  keycloak: {
    profile: 'keycloak',
    set: ({ name, ports }) => {
      const host = `auth.${name}.localhost`;
      const url = `http://${host}:${ports.KEYCLOAK_PORT}`;
      return {
        KEYCLOAK_HOST: host,
        BEABEE_IDP_PROVIDER: 'keycloak',
        BEABEE_IDP_SETTINGS_URL: url,
        BEABEE_IDP_SETTINGS_REALM: 'beabee',
        BEABEE_IDP_SETTINGS_CLIENTID: 'beabee-provisioning',
        BEABEE_IDP_SETTINGS_CLIENTSECRET: 'beabee-dev-secret',
        BEABEE_LOGIN_PROVIDER: 'oidc',
        BEABEE_LOGIN_SETTINGS_ISSUER: `${url}/realms/beabee`,
        BEABEE_LOGIN_SETTINGS_CLIENTID: 'beabee-login',
      };
    },
    // Seeded contacts have no Keycloak user yet; Keycloak starts slowest
    seeded: async ({ stack, backendCli }, { logins }) => {
      await compose(stack, 'up', '--detach', '--wait', 'auth');
      await backendCli('user', 'provision');
      await setKeycloakPasswords(stack, logins);
    },
  },
  // The developer's own dev instance, see docs/oidc-local-development.md
  zitadel: {
    set: { BEABEE_IDP_PROVIDER: 'zitadel', BEABEE_LOGIN_PROVIDER: 'oidc' },
    // Registers the stack's login callback; the hosted instance can't reach
    // the stack's mail server
    setup: ({ backendCli }) =>
      backendCli('setup', 'integrations', 'idp', '--skip-email'),
    seeded: async ({ env, backendCli }, { logins }) => {
      await backendCli('user', 'provision');
      await setZitadelPasswords(env, logins);
    },
    findObjects: findZitadelUsers,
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

/**
 * The fixed settings of the enabled integrations. Integrations that set the
 * same setting, such as the newsletter provider, exclude each other
 */
export function getIntegrationSettings(
  stack: Stack,
  integrations: string[]
): Record<string, string> {
  const setBy = new Map<string, string>();
  const settings: Record<string, string> = {};
  for (const name of integrations) {
    const { set = {} } = INTEGRATIONS[name];
    for (const [key, value] of Object.entries(
      typeof set === 'function' ? set(stack) : set
    )) {
      const other = setBy.get(key);
      if (other) {
        throw new Error(`${other} and ${name} both set ${key}: enable one`);
      }
      setBy.set(key, name);
      settings[key] = value;
    }
  }
  return settings;
}
