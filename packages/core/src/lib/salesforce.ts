import {
  type ContactOriginData,
  NewsletterStatus,
} from '@beabee/beabee-common';

import axios, { AxiosInstance } from 'axios';

import { SalesforceContactSyncConfig, config } from '#config/config';
import { CantUpdateNewsletterGroupsError } from '#errors/index';
import { log as mainLogger } from '#logging';
import type { Contact, ContactProfile } from '#models/index';
import type {
  ContactSyncFailure,
  NewsletterContact,
  SFCollectionResult,
  SFNewsletterProfile,
  SFProfileId,
  SFProfileUpsert,
  SFQueryResult,
  SFTokenResponse,
  UpdateNewsletterContact,
} from '#type/index';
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

/** The most records one sObject Collections request accepts */
const COLLECTION_SIZE = 200;

/**
 * A SOQL string literal
 *
 * @param value The string
 * @returns The quoted and escaped literal
 */
export function soqlString(value: string): string {
  return `'${value.replace(/\\/g, '\\\\').replace(/'/g, "\\'")}'`;
}

/**
 * Run a SOQL query
 *
 * @param api The Salesforce client
 * @param soql The query
 * @returns The records of all its result pages
 */
export async function queryAll<T>(
  api: AxiosInstance,
  soql: string
): Promise<T[]> {
  let resp = await api.get<SFQueryResult<T>>('query', { params: { q: soql } });
  const records = resp.data.records;
  while (resp.data.nextRecordsUrl) {
    // The URL starts at the instance root, the client's base URL already
    // includes the API path
    resp = await api.get<SFQueryResult<T>>(
      resp.data.nextRecordsUrl.replace(/^\/services\/data\/[^/]+\//, '')
    );
    records.push(...resp.data.records);
  }
  return records;
}

/**
 * Create or update contacts' profiles, addressed by the beabee contact ID,
 * through sObject Collections, 200 per request
 *
 * @param api The Salesforce client
 * @param profiles The contacts' profile fields
 * @returns The contacts whose profiles Salesforce refused
 */
export async function upsertProfiles(
  api: AxiosInstance,
  profiles: SFProfileUpsert[]
): Promise<ContactSyncFailure[]> {
  const failures: ContactSyncFailure[] = [];
  for (let i = 0; i < profiles.length; i += COLLECTION_SIZE) {
    const batch = profiles.slice(i, i + COLLECTION_SIZE);
    const resp = await api.patch<SFCollectionResult[]>(
      `composite/sobjects/${PROFILE_OBJECT}/${PROFILE_ID_FIELD}`,
      {
        allOrNone: false,
        records: batch.map(({ contactId, fields }) => ({
          attributes: { type: PROFILE_OBJECT },
          [PROFILE_ID_FIELD]: contactId,
          ...fields,
        })),
      }
    );
    failures.push(...collectionFailures(resp.data, batch));
  }
  return failures;
}

/**
 * Delete contacts' profiles through sObject Collections, 200 per request.
 * Contacts without a profile are skipped
 *
 * @param api The Salesforce client
 * @param contactIds The beabee contact IDs
 * @returns The contacts whose profiles Salesforce refused to delete
 */
export async function deleteProfiles(
  api: AxiosInstance,
  contactIds: string[]
): Promise<ContactSyncFailure[]> {
  const failures: ContactSyncFailure[] = [];
  for (let i = 0; i < contactIds.length; i += COLLECTION_SIZE) {
    const batch = contactIds.slice(i, i + COLLECTION_SIZE).map(soqlString);
    // Collections delete by record ID only, not by external ID
    const profiles = await queryAll<SFProfileId>(
      api,
      `SELECT Id, ${PROFILE_ID_FIELD} FROM ${PROFILE_OBJECT} WHERE ${PROFILE_ID_FIELD} IN (${batch.join(', ')})`
    );
    if (profiles.length === 0) continue;

    const resp = await api.delete<SFCollectionResult[]>('composite/sobjects', {
      params: { ids: profiles.map((p) => p.Id).join(','), allOrNone: false },
    });
    failures.push(
      ...collectionFailures(
        resp.data,
        profiles.map((p) => ({ contactId: p.beabeeID_bee__c }))
      )
    );
  }
  return failures;
}

/** The refused records of a Collections response, in request order */
function collectionFailures(
  results: SFCollectionResult[],
  batch: { contactId: string }[]
): ContactSyncFailure[] {
  return results.flatMap((result, j) =>
    result.success
      ? []
      : [
          {
            contactId: batch[j].contactId,
            error: result.errors.map((e) => e.message).join('; '),
          },
        ]
  );
}

/** The newsletter groups, each backed by a checkbox on the profile */
export const NEWSLETTER_GROUPS = [
  { id: 'spotlight', label: 'Spotlight', field: 'Spotlight_bee__c' },
  { id: 'updates', label: 'Updates', field: 'Receive_Updates__c' },
] as const;

/**
 * The contact's groups after the update is applied to their previous groups
 *
 * @param contact The newsletter update
 * @returns The group IDs
 */
export function applyGroupChange(contact: UpdateNewsletterContact): string[] {
  const current = contact.previous?.groups ?? [];
  const groups = contact.groups;
  if (!groups) return current;

  const unknown = groups.filter(
    (id) => !NEWSLETTER_GROUPS.some((g) => g.id === id)
  );
  if (unknown.length > 0) {
    throw new CantUpdateNewsletterGroupsError(
      `Unknown newsletter groups: ${unknown.join(', ')}`
    );
  }

  switch (contact.newsletterGroupChange) {
    case 'add':
      return [...new Set([...current, ...groups])];
    case 'remove':
      return current.filter((id) => !groups.includes(id));
    default:
      return groups;
  }
}

/**
 * Map a newsletter update to its beabee_Profile__c fields. The double opt-in
 * date is set when the update changes the status to subscribed.
 *
 * @param contact The newsletter update
 * @param groups The contact's groups after the update
 * @returns A record of Salesforce field API names to values
 */
export function nlContactToProfileFields(
  contact: UpdateNewsletterContact,
  groups: string[]
): Record<string, unknown> {
  const newlySubscribed =
    contact.status === NewsletterStatus.Subscribed &&
    contact.previous?.status !== NewsletterStatus.Subscribed;
  return {
    ...identityFields(contact),
    ...Object.fromEntries(
      NEWSLETTER_GROUPS.map((g) => [g.field, groups.includes(g.id)])
    ),
    ...(newlySubscribed && {
      DOIDate_bee__c: new Date().toISOString().slice(0, 10),
    }),
    // The flow linking profiles to contacts only runs on this status
    Sync_Status__c: 'Updated',
  };
}

/**
 * Map a profile to a newsletter contact. The contact is subscribed when the
 * double opt-in date is set.
 *
 * @param profile The profile's newsletter fields
 * @returns The newsletter contact
 */
export function profileToNlContact(
  profile: SFNewsletterProfile
): NewsletterContact {
  return {
    email: profile.EMail_bee__c,
    firstname: profile.FirstName_bee__c ?? '',
    lastname: profile.LastName_bee__c ?? '',
    status: profile.DOIDate_bee__c
      ? NewsletterStatus.Subscribed
      : NewsletterStatus.None,
    groups: NEWSLETTER_GROUPS.filter((g) => profile[g.field]).map((g) => g.id),
    joined: new Date(profile.CreatedDate),
    tags: [],
    fields: {},
    isActiveMember: false,
    isActiveUser: false,
  };
}
