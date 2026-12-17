import { SalesforceContactSyncConfig } from '#config/config';
import {
  contactToProfileFields,
  createInstance,
  deleteProfiles,
  upsertProfiles,
} from '#lib/salesforce';
import type { Contact } from '#models/index';
import type { ContactSyncBulkProvider, ContactSyncFailure } from '#type/index';

/**
 * Upserts and deletes beabee_Profile__c records through the sObject
 * Collections resource, which takes up to 200 records per request and counts
 * as one API call.
 */
export class SalesforceBulkProvider implements ContactSyncBulkProvider {
  private readonly api;

  constructor(settings: SalesforceContactSyncConfig['settings']) {
    this.api = createInstance(settings);
  }

  async upsertContacts(contacts: Contact[]): Promise<ContactSyncFailure[]> {
    return upsertProfiles(
      this.api,
      contacts.map((contact) => ({
        contactId: contact.id,
        fields: contactToProfileFields(contact),
      }))
    );
  }

  async deleteContacts(contactIds: string[]): Promise<ContactSyncFailure[]> {
    return deleteProfiles(this.api, contactIds);
  }
}
