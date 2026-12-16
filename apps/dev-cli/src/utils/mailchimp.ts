import { createHash } from 'node:crypto';

import type {
  MailchimpMembers,
  ProviderObject,
  StackLocation,
} from '../types/index.ts';
import { expectRemoved } from './provider.ts';
import { getEmailPrefix } from './stack.ts';

/** The audience's members with the stack's emails */
export async function findMailchimpMembers(
  stack: StackLocation,
  env: NodeJS.Dict<string>
): Promise<ProviderObject[]> {
  const prefix = getEmailPrefix(stack);
  const list = `https://${env.BEABEE_NEWSLETTER_SETTINGS_DATACENTER}.api.mailchimp.com/3.0/lists/${env.BEABEE_NEWSLETTER_SETTINGS_LISTID}`;
  const headers = {
    authorization: `Basic ${Buffer.from(`beabee:${env.BEABEE_NEWSLETTER_SETTINGS_APIKEY}`).toString('base64')}`,
  };
  const members: ProviderObject[] = [];
  // Mailchimp can't filter by prefix; a developer's audience is small
  for (let offset = 0; ; offset += 1000) {
    const response = await fetch(
      `${list}/members?count=1000&offset=${offset}&fields=members.email_address,total_items`,
      { headers }
    );
    if (!response.ok) {
      throw new Error(`Mailchimp listed no members: ${response.status}`);
    }
    const page: MailchimpMembers = await response.json();
    // Archived members aren't listed
    for (const { email_address: email } of page.members) {
      if (!email.startsWith(prefix)) continue;
      const hash = createHash('md5').update(email.toLowerCase()).digest('hex');
      members.push({
        provider: 'Mailchimp',
        label: email,
        remove: async () =>
          expectRemoved(
            // Archived, as a permanently deleted email can't be added again
            await fetch(`${list}/members/${hash}`, {
              method: 'DELETE',
              headers,
            }),
            email
          ),
      });
    }
    if (offset + 1000 >= page.total_items) return members;
  }
}
