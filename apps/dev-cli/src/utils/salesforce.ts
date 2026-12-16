import type {
  ProviderObject,
  SalesforceQuery,
  SalesforceToken,
  StackLocation,
} from '../types/index.ts';
import { expectRemoved } from './provider.ts';
import { getEmailPrefix } from './stack.ts';

// The version core's Salesforce client uses
const SALESFORCE_API = 'v60.0';

/**
 * The contact sync and the newsletter provider write the same profile
 * records, so either's credentials find them
 */
export async function findSalesforceRecords(
  stack: StackLocation,
  env: NodeJS.Dict<string>,
  service: 'CONTACTSYNC' | 'NEWSLETTER'
): Promise<ProviderObject[]> {
  const prefix = getEmailPrefix(stack);
  const tokenResponse = await fetch(
    env[`BEABEE_${service}_SETTINGS_AUTHURL`] ?? '',
    {
      method: 'POST',
      body: new URLSearchParams({
        grant_type: 'client_credentials',
        client_id: env[`BEABEE_${service}_SETTINGS_CLIENTID`] ?? '',
        client_secret: env[`BEABEE_${service}_SETTINGS_CLIENTSECRET`] ?? '',
      }),
    }
  );
  if (!tokenResponse.ok) {
    throw new Error(`Salesforce gave no token: ${tokenResponse.status}`);
  }
  const token: SalesforceToken = await tokenResponse.json();
  const api = `${token.instance_url}/services/data/${SALESFORCE_API}`;
  const headers = { authorization: `Bearer ${token.access_token}` };
  // Stack names are [a-z0-9-], so the prefix needs no escaping
  const soql = `SELECT Id, EMail_bee__c FROM beabee_Profile__c WHERE EMail_bee__c LIKE '${prefix}%'`;
  const response = await fetch(`${api}/query?q=${encodeURIComponent(soql)}`, {
    headers,
  });
  if (!response.ok) {
    throw new Error(`Salesforce query failed: ${response.status}`);
  }
  const result: SalesforceQuery = await response.json();
  return result.records.map(({ Id, EMail_bee__c }) => ({
    provider: 'Salesforce',
    label: EMail_bee__c,
    remove: async () =>
      expectRemoved(
        await fetch(`${api}/sobjects/beabee_Profile__c/${Id}`, {
          method: 'DELETE',
          headers,
        }),
        EMail_bee__c
      ),
  }));
}
