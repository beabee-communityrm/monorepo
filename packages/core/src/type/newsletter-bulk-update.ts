import { UpdateNewsletterContact } from './update-newsletter-contact.js';

/** A newsletter update with the ID of the contact it belongs to */
export interface NewsletterBulkUpdate extends UpdateNewsletterContact {
  contactId: string;
}
