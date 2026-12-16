/** Something a stack created in a provider's account */
export interface ProviderObject {
  provider: string;
  /** What it is, e.g. its email, for the list before deleting */
  label: string;
  remove(): Promise<void>;
}

/** The parts of Mailchimp's member list that dev-cli reads */
export interface MailchimpMembers {
  members: { email_address: string }[];
  total_items: number;
}

/** The parts of a Salesforce query result that dev-cli reads */
export interface SalesforceQuery {
  records: { Id: string; EMail_bee__c: string }[];
}

/** The parts of Salesforce's token response that dev-cli reads */
export interface SalesforceToken {
  access_token: string;
  instance_url: string;
}

/** The part of Zitadel's user search response with the users' emails */
export interface ZitadelUserList {
  result?: { userId: string; human?: { email?: { email?: string } } }[];
}
