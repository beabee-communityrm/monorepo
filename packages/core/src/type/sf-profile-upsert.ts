/** The fields to write to a contact's beabee_Profile__c record */
export interface SFProfileUpsert {
  contactId: string;
  fields: Record<string, unknown>;
}
