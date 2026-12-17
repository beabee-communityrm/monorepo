import config from '#config/config';
import { getRepository } from '#database';
import { log as mainLogger } from '#logging';
import { Contact, ContactNewsletter } from '#models';
import {
  MailchimpBulkProvider,
  NoneBulkProvider,
  SalesforceBulkProvider,
} from '#providers/newsletter-bulk/index';
import {
  NewsletterBulkProvider,
  NewsletterBulkUpdate,
  NewsletterContact,
  NewsletterFetchContactsOpts,
} from '#type';
import { convertContactToNlUpdate } from '#utils/newsletter';

const log = mainLogger.child({ app: 'newsletter-bulk-service' });

/**
 * Convert a list of contacts to a list of newsletter updates that can be sent
 * to the newsletter provider, ignoring any contacts that shouldn't be synced
 *
 * @param contacts The list of contacts
 * @returns A list of valid newsletter updates
 */
function getValidNlUpdates(contacts: Contact[]): NewsletterBulkUpdate[] {
  return contacts.flatMap((c) => {
    const update = convertContactToNlUpdate(c, c.contribution);
    return update ? [{ ...update, contactId: c.id }] : [];
  });
}

class NewsletterBulkService {
  private readonly provider: NewsletterBulkProvider =
    config.newsletter.provider === 'mailchimp'
      ? new MailchimpBulkProvider(config.newsletter.settings)
      : config.newsletter.provider === 'salesforce'
        ? new SalesforceBulkProvider(config.newsletter.settings)
        : new NoneBulkProvider();

  get isEnabled(): boolean {
    return (
      config.newsletter.provider === 'mailchimp' ||
      config.newsletter.provider === 'salesforce'
    );
  }

  /**
   * Upserts the list of contacts to the newsletter provider. Unlike
   * NewsletterService.upsertContact, this syncs the basic contact information
   * only, associated data such as the active member tag should be handled
   * separately.
   *
   * @param contacts The contacts to upsert
   * @returns The number of contacts that failed
   */
  async upsertContacts(contacts: Contact[]): Promise<number> {
    log.info(`Upsert ${contacts.length} contacts`);
    return await this.provider.upsertContacts(getValidNlUpdates(contacts));
  }

  /**
   * Archive a list of contacts in the newsletter provider
   *
   * @param contacts The contacts to archive
   * @returns The number of contacts that failed
   */
  async archiveContacts(contacts: Contact[]): Promise<number> {
    log.info(`Archive ${contacts.length} contacts`);
    return await this.provider.archiveContacts(getValidNlUpdates(contacts));
  }

  /**
   * Fetch all contacts from the newsletter provider with optional filters
   *
   * @param opts Options for fetching contacts
   * @returns List of newsletter contacts
   */
  async fetchNewsletterContacts(
    opts?: NewsletterFetchContactsOpts
  ): Promise<NewsletterContact[]> {
    return await this.provider.fetchContacts(opts);
  }

  async updateContactTags(
    updates: { email: string; tags: { name: string; active: boolean }[] }[]
  ): Promise<number> {
    log.info(`Update tags for ${updates.length} contacts`);
    return await this.provider.updateContactTags(updates);
  }

  /**
   * Add the given tag to the list of contacts
   *
   * @param contacts List of contacts
   * @param tag The tag to add
   * @returns The number of contacts that failed
   */
  async addTagToContacts(contacts: Contact[], tag: string): Promise<number> {
    log.info(`Add tag ${tag} to ${contacts.length} contacts`);
    return await this.updateContactTags(
      getValidNlUpdates(contacts).map((m) => ({
        email: m.email,
        tags: [{ name: tag, active: true }],
      }))
    );
  }

  /**
   * Remove the given tag from the list of contacts. Any contacts that don't
   * have the tag will be ignored.
   *
   * @param contacts  List of contacts
   * @param tag The tag to remove
   * @returns The number of contacts that failed
   */
  async removeTagFromContacts(
    contacts: Contact[],
    tag: string
  ): Promise<number> {
    log.info(`Remove tag ${tag} from ${contacts.length} contacts`);
    return await this.updateContactTags(
      getValidNlUpdates(contacts).map((m) => ({
        email: m.email,
        tags: [{ name: tag, active: false }],
      }))
    );
  }

  /**
   * Update a list of contacts' newsletter status and groups, without syncing to
   * the newsletter provider
   *
   * @param contactUpdateRequests The contacts to update
   */
  async updateContactNlData(
    contactUpdateRequests: {
      contact: Contact;
      updates: Partial<Pick<ContactNewsletter, 'status' | 'groups'>>;
    }[]
  ): Promise<void> {
    for (const { contact, updates } of contactUpdateRequests) {
      await getRepository(ContactNewsletter).update(contact.id, updates);
      if (contact.newsletter) {
        Object.assign(contact.newsletter, updates);
      }
    }
  }
}

export const newsletterBulkService = new NewsletterBulkService();
export default NewsletterBulkService;
