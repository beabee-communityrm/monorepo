import {
  NewsletterBulkProvider,
  NewsletterBulkUpdate,
  NewsletterContact,
} from '#type';

export class NoneBulkProvider implements NewsletterBulkProvider {
  async updateContactTags(): Promise<number> {
    return 0;
  }
  async fetchContacts(): Promise<NewsletterContact[]> {
    return [];
  }
  async upsertContacts(contacts: NewsletterBulkUpdate[]): Promise<number> {
    return 0;
  }
  async archiveContacts(
    contacts: Pick<NewsletterBulkUpdate, 'contactId' | 'email'>[]
  ): Promise<number> {
    return 0;
  }
}
