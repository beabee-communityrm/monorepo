/** A page of Salesforce SOQL query results */
export interface SFQueryResult<T> {
  records: T[];
  done: boolean;
  nextRecordsUrl?: string;
}
