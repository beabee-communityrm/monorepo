/** The newsletter fields of a beabee_Profile__c record */
export interface SFNewsletterProfile {
  EMail_bee__c: string;
  FirstName_bee__c: string | null;
  LastName_bee__c: string | null;
  DOIDate_bee__c: string | null;
  Spotlight_bee__c: boolean;
  Receive_Updates__c: boolean;
  CreatedDate: string;
}
