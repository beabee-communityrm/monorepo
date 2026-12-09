import type { ContactOriginData } from '@beabee/beabee-common';

import axios, { AxiosInstance } from 'axios';

import { SalesforceContactSyncConfig, config } from '#config/config';
import { log as mainLogger } from '#logging';
import type { Contact, ContactProfile } from '#models/index';
import type { SFTokenResponse } from '#type/index';
import { truncateForLog } from '#utils/log';

const log = mainLogger.child({ app: 'salesforce' });

type SFSettings = Pick<
  SalesforceContactSyncConfig['settings'],
  'authUrl' | 'clientId' | 'clientSecret'
>;

/** The REST API version the requests and response handling are written for */
const API_VERSION = 'v60.0';

export const PROFILE_OBJECT = 'beabee_Profile__c';
/** External ID on the profile object holding the beabee contact ID. */
export const PROFILE_ID_FIELD = 'beabeeID_bee__c';

/**
 * The REST resource of a contact's profile, addressed by the beabee contact ID
 *
 * @param contactId The beabee contact ID
 * @returns The resource path relative to the API base URL
 */
export function profileUrl(contactId: string): string {
  return `sobjects/${PROFILE_OBJECT}/${PROFILE_ID_FIELD}/${contactId}`;
}

/**
 * Create a Salesforce REST client. Handles OAuth2 client-credentials token
 * acquisition and in-memory caching, injecting the bearer token and the
 * instance base URL on every request. On a 401 the cached token is cleared and
 * the request is retried once.
 *
 * @param settings The Salesforce settings
 * @returns The configured axios instance
 */
export function createInstance(settings: SFSettings): AxiosInstance {
  let token: SFTokenResponse | undefined;

  async function fetchToken(): Promise<SFTokenResponse> {
    log.info('Fetching Salesforce access token');
    const body = new URLSearchParams({
      grant_type: 'client_credentials',
      client_id: settings.clientId,
      client_secret: settings.clientSecret,
    });
    try {
      const resp = await axios.post<SFTokenResponse>(settings.authUrl, body, {
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      });
      return resp.data;
    } catch (err) {
      // A plain error keeps the client secret in the request config out of
      // logs, and a token 401 out of the response interceptor's retry
      if (!axios.isAxiosError(err)) throw err;
      throw new Error(
        `Salesforce token request failed with status ${err.response?.status}: ${truncateForLog(err.response?.data)}`
      );
    }
  }

  async function getToken(): Promise<SFTokenResponse> {
    if (!token) token = await fetchToken();
    return token;
  }

  const instance = axios.create();

  instance.interceptors.request.use(async (config) => {
    const t = await getToken();
    config.baseURL = `${t.instance_url}/services/data/${API_VERSION}/`;
    config.headers.set('Authorization', `Bearer ${t.access_token}`);
    log.info(`${config.method} ${config.url}`, { params: config.params });
    return config;
  });

  instance.interceptors.response.use(
    (response) => response,
    async (error) => {
      const status = error.response?.status;
      const original = error.config;
      // Retry once with a fresh token if the cached one has expired
      if (status === 401 && original && !original._sfRetried) {
        log.info('Salesforce token expired, refreshing');
        token = undefined;
        original._sfRetried = true;
        return instance.request(original);
      }
      log.error('Salesforce API returned with status ' + status, {
        status,
        data: truncateForLog(error.response?.data),
      });
      return Promise.reject(error);
    }
  );

  return instance;
}

/** The contact fields that feed `contactToProfileFields`. */
export const SYNCED_CONTACT_FIELDS: ReadonlySet<string> = new Set([
  'email',
  'firstname',
  'lastname',
] satisfies (keyof Contact)[]);

/** The profile fields that feed `contactToProfileFields`. */
export const SYNCED_PROFILE_FIELDS: ReadonlySet<string> = new Set([
  'deliveryAddress',
] satisfies (keyof ContactProfile)[]);

/**
 * Map a contact to its beabee_Profile__c fields. Text values are cut to the
 * field lengths in Salesforce so an overlong value can't fail the whole sync.
 *
 * @param contact The contact, with its profile loaded
 * @returns A record of Salesforce field API names to values
 */
export function contactToProfileFields(
  contact: Contact
): Record<string, unknown> {
  const address = contact.profile.deliveryAddress;

  return {
    ...identityFields(contact),
    ProfileCreateDate_bee__c: contact.joined.toISOString(),
    FirstLogin_bee__c: contact.joined.toISOString(),
    LastSeen_bee__c: contact.lastSeen?.toISOString() ?? null,
    beabeeProfileLink_bee__c: `${config.audience}/admin/contacts/${contact.id}`,
    MailingStreet_bee__c: address
      ? [address.line1, address.line2].filter(Boolean).join('\n').slice(0, 100)
      : null,
    MailingCity_bee__c: address?.city.slice(0, 100) ?? null,
    MailingPostcode_bee__c: address?.postcode.slice(0, 12) ?? null,
    MailingCountry_bee__c: address?.country?.slice(0, 100) ?? null,
    // The flow linking profiles to contacts only runs on this status, and the
    // field has no default value
    Sync_Status__c: 'Updated',
  };
}

/**
 * The profile fields recording where a contact signed up from. Only written
 * when the profile is created, as the origin never changes afterwards.
 *
 * @param origin The signup origin
 * @returns A record of Salesforce field API names to values
 */
export function originToProfileFields(
  origin: ContactOriginData
): Record<string, string | null> {
  return {
    utm_source__c: origin.source.slice(0, 100) || null,
    utm_medium__c: origin.medium.slice(0, 100) || null,
    utm_campaign__c: origin.campaign.slice(0, 100) || null,
  };
}

/**
 * The profile fields identifying a contact. Both the contact sync and the
 * newsletter provider write them, as `Name` and `EMail_bee__c` are required to
 * create the record. Text values are cut to the field lengths in Salesforce.
 *
 * @param contact The contact's email and names
 * @returns A record of Salesforce field API names to values
 */
export function identityFields(
  contact: Pick<Contact, 'email' | 'firstname' | 'lastname'>
): Record<string, string> {
  const name =
    `${contact.firstname} ${contact.lastname}`.trim() || contact.email;
  return {
    Name: name.slice(0, 80),
    EMail_bee__c: contact.email,
    FirstName_bee__c: contact.firstname.slice(0, 40),
    LastName_bee__c: contact.lastname.slice(0, 50),
  };
}
