import {
  NewsletterBulkProvider,
  NewsletterBulkUpdate,
  NewsletterContact,
} from '#type';

export class NoneBulkProvider implements NewsletterBulkProvider {
  async updateContactTags(): Promise<void> {}
  async fetchContacts(): Promise<NewsletterContact[]> {
    return [];
  }
  async upsertContacts(contacts: NewsletterBulkUpdate[]): Promise<void> {}
  async archiveContacts(
    contacts: Pick<NewsletterBulkUpdate, 'contactId' | 'email'>[]
  ): Promise<void> {}
}
