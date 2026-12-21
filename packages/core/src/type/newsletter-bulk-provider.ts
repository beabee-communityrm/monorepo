import { NewsletterBulkUpdate } from './newsletter-bulk-update.js';
import { NewsletterContact } from './newsletter-contact.js';
import { NewsletterFetchContactsOpts } from './newsletter-fetch-contact-opts.js';

/** The write methods return the number of contacts that failed */
export interface NewsletterBulkProvider {
  updateContactTags(
    updates: { email: string; tags: { name: string; active: boolean }[] }[]
  ): Promise<number>;
  fetchContacts(
    opts?: NewsletterFetchContactsOpts
  ): Promise<NewsletterContact[]>;
  upsertContacts(contacts: NewsletterBulkUpdate[]): Promise<number>;
  archiveContacts(
    contacts: Pick<NewsletterBulkUpdate, 'contactId' | 'email'>[]
  ): Promise<number>;
}
