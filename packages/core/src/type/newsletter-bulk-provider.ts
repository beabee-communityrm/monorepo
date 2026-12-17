import { NewsletterBulkUpdate } from './newsletter-bulk-update.js';
import { NewsletterContact } from './newsletter-contact.js';
import { NewsletterFetchContactsOpts } from './newsletter-fetch-contact-opts.js';

export interface NewsletterBulkProvider {
  updateContactTags(
    updates: { email: string; tags: { name: string; active: boolean }[] }[]
  ): Promise<void>;
  fetchContacts(
    opts?: NewsletterFetchContactsOpts
  ): Promise<NewsletterContact[]>;
  upsertContacts(contacts: NewsletterBulkUpdate[]): Promise<void>;
  archiveContacts(
    contacts: Pick<NewsletterBulkUpdate, 'contactId' | 'email'>[]
  ): Promise<void>;
}
