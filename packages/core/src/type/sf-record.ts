/** A Salesforce record reduced to its record ID */
export interface SFRecord {
  Id: string;
}

/** A beabee_Profile__c record's ID and the beabee contact ID it holds */
export interface SFProfileId extends SFRecord {
  beabeeID_bee__c: string;
}
