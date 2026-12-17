/** The result for one record of a Salesforce sObject Collections request */
export interface SFCollectionResult {
  success: boolean;
  errors: { statusCode: string; message: string }[];
}
