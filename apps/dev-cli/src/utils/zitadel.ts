import type { StackLogin, ZitadelUserSearch } from '../types/index.ts';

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
