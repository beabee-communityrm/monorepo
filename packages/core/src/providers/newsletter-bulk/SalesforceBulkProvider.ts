import { SalesforceNewsletterConfig, config } from '#config/config';
import {
  NEWSLETTER_GROUPS,
  PROFILE_OBJECT,
  applyGroupChange,
  createInstance,
  deleteProfiles,
  nlContactToProfileFields,
  profileToNlContact,
  queryAll,
  soqlString,
  upsertProfiles,
} from '#lib/salesforce';
import { log as mainLogger } from '#logging';
import {
  ContactSyncFailure,
  NewsletterBulkProvider,
  NewsletterBulkUpdate,
  NewsletterContact,
  NewsletterFetchContactsOpts,
  SFNewsletterProfile,
} from '#type/index';

const log = mainLogger.child({ app: 'salesforce-newsletter-bulk-provider' });

/** The most emails one query filters by */
const BATCH_SIZE = 200;

const PROFILE_FIELDS: (keyof SFNewsletterProfile)[] = [
  'EMail_bee__c',
  'FirstName_bee__c',
  'LastName_bee__c',
  'DOIDate_bee__c',
  ...NEWSLETTER_GROUPS.map((g) => g.field),
  'CreatedDate',
];

/**
 * Writes newsletter state to beabee_Profile__c records, addressed by the beabee
 * contact ID, through the sObject Collections resource, which takes up to 200
 * records per request. Writes the same fields as the single contact provider.
 * When the contact sync provider is also Salesforce it owns the records'
 * deletion.
 */
export class SalesforceBulkProvider implements NewsletterBulkProvider {
  private readonly api;
  private readonly ownsProfile = config.contactSync.provider !== 'salesforce';

  constructor(settings: SalesforceNewsletterConfig['settings']) {
    this.api = createInstance(settings);
  }

  async updateContactTags(): Promise<number> {
    return 0;
  }

  /**
   * Read the newsletter state of the profiles that have one: an opt-in date or
   * a group. A profile the contact sync created holds none
   *
   * @param opts Options to filter the profiles
   * @returns The list of newsletter contacts
   */
  async fetchContacts(
    opts?: NewsletterFetchContactsOpts
  ): Promise<NewsletterContact[]> {
    const since = opts?.updated?.since;
    const until = opts?.updated?.until;
    const conditions = [
      `(DOIDate_bee__c != null OR ${NEWSLETTER_GROUPS.map((g) => `${g.field} = true`).join(' OR ')})`,
      ...(since ? [`LastModifiedDate >= ${soqlDateTime(since)}`] : []),
      ...(until ? [`LastModifiedDate < ${soqlDateTime(until)}`] : []),
    ];
    const select = `SELECT ${PROFILE_FIELDS.join(', ')} FROM ${PROFILE_OBJECT}`;

    if (!opts?.emails) {
      const profiles = await queryAll<SFNewsletterProfile>(
        this.api,
        `${select} WHERE ${conditions.join(' AND ')}`
      );
      return profiles.map(profileToNlContact);
    }

    const contacts: NewsletterContact[] = [];
    for (let i = 0; i < opts.emails.length; i += BATCH_SIZE) {
      const emails = opts.emails.slice(i, i + BATCH_SIZE).map(soqlString);
      const profiles = await queryAll<SFNewsletterProfile>(
        this.api,
        `${select} WHERE ${[...conditions, `EMail_bee__c IN (${emails.join(', ')})`].join(' AND ')}`
      );
      contacts.push(...profiles.map(profileToNlContact));
    }
    return contacts;
  }

  async upsertContacts(contacts: NewsletterBulkUpdate[]): Promise<number> {
    return logFailures(
      'Upsert',
      await upsertProfiles(
        this.api,
        contacts.map((contact) => ({
          contactId: contact.contactId,
          fields: nlContactToProfileFields(contact, applyGroupChange(contact)),
        }))
      )
    );
  }

  /**
   * Delete the contacts' profiles, skipping contacts that have none
   *
   * @param contacts The contacts to archive
   */
  async archiveContacts(
    contacts: Pick<NewsletterBulkUpdate, 'contactId' | 'email'>[]
  ): Promise<number> {
    if (!this.ownsProfile) return 0;
    return logFailures(
      'Delete',
      await deleteProfiles(
        this.api,
        contacts.map((contact) => contact.contactId)
      )
    );
  }
}

/** Log the failures and return how many there are */
function logFailures(action: string, failures: ContactSyncFailure[]): number {
  for (const { contactId, error } of failures) {
    log.error(`${action} failed for contact ${contactId}: ${error}`);
  }
  return failures.length;
}

/** SOQL datetime literals take no fractional seconds */
function soqlDateTime(date: Date): string {
  return date.toISOString().replace(/\.\d+Z$/, 'Z');
}
