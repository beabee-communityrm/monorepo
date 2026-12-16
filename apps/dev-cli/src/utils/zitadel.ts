import type {
  ProviderObject,
  StackLocation,
  StackLogin,
  ZitadelUserList,
  ZitadelUserSearch,
} from '../types/index.ts';
import { expectRemoved } from './provider.ts';
import { getEmailPrefix } from './stack.ts';

/**
 * Give the users in the stack's Zitadel instance the passwords of their
 * contacts, so the same logins work with OIDC login. Users are found by
 * email
 * @param env The stack's settings, with the instance's URL and token
 */
export async function setZitadelPasswords(
  env: NodeJS.Dict<string>,
  logins: StackLogin[]
): Promise<void> {
  const url = env.BEABEE_IDP_SETTINGS_URL ?? '';
  const headers = {
    authorization: `Bearer ${env.BEABEE_IDP_SETTINGS_PAT ?? ''}`,
    'content-type': 'application/json',
  };
  for (const { email, password } of logins) {
    const searchResponse = await fetch(`${url}/v2/users`, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        queries: [{ emailQuery: { emailAddress: email } }],
      }),
    });
    const search: ZitadelUserSearch = await searchResponse.json();
    for (const { userId } of search.result ?? []) {
      const response = await fetch(`${url}/v2/users/${userId}/password`, {
        method: 'POST',
        headers,
        body: JSON.stringify({
          newPassword: { password, changeRequired: false },
        }),
      });
      if (!response.ok) {
        throw new Error(
          `Zitadel refused the password of ${email}: ${response.status} ${await response.text()}`
        );
      }
    }
  }
}

/** The instance's users with the stack's emails */
export async function findZitadelUsers(
  stack: StackLocation,
  env: NodeJS.Dict<string>
): Promise<ProviderObject[]> {
  const prefix = getEmailPrefix(stack);
  const url = env.BEABEE_IDP_SETTINGS_URL ?? '';
  const headers = {
    authorization: `Bearer ${env.BEABEE_IDP_SETTINGS_PAT ?? ''}`,
    'content-type': 'application/json',
  };
  const response = await fetch(`${url}/v2/users`, {
    method: 'POST',
    headers,
    body: JSON.stringify({
      query: { limit: 1000 },
      queries: [
        {
          emailQuery: {
            emailAddress: prefix,
            method: 'TEXT_QUERY_METHOD_STARTS_WITH',
          },
        },
      ],
    }),
  });
  if (!response.ok) {
    throw new Error(`Zitadel listed no users: ${response.status}`);
  }
  const list: ZitadelUserList = await response.json();
  return (list.result ?? []).map(({ userId, human }) => ({
    provider: 'Zitadel',
    label: human?.email?.email ?? userId,
    remove: async () =>
      expectRemoved(
        await fetch(`${url}/v2/users/${userId}`, { method: 'DELETE', headers }),
        userId
      ),
  }));
}
