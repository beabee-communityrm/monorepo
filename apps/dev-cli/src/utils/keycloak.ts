import type {
  KeycloakToken,
  KeycloakUser,
  Stack,
  StackLogin,
} from '../types/index.ts';

/**
 * Give the users in the stack's Keycloak the passwords of their contacts,
 * so the same logins work with OIDC login. Users are found by email, which
 * is their username
 */
export async function setKeycloakPasswords(
  stack: Stack,
  logins: StackLogin[]
): Promise<void> {
  // The host may not resolve the stack's *.localhost names, browsers do
  const url = `http://localhost:${stack.ports.KEYCLOAK_PORT}`;
  // The provisioning client from packages/docker/keycloak/realm.json
  const tokenResponse = await fetch(
    `${url}/realms/beabee/protocol/openid-connect/token`,
    {
      method: 'POST',
      body: new URLSearchParams({
        grant_type: 'client_credentials',
        client_id: 'beabee-provisioning',
        client_secret: 'beabee-dev-secret',
      }),
    }
  );
  if (!tokenResponse.ok) {
    throw new Error(`Keycloak gave no token: ${tokenResponse.status}`);
  }
  const token: KeycloakToken = await tokenResponse.json();
  const headers = {
    authorization: `Bearer ${token.access_token}`,
    'content-type': 'application/json',
  };

  for (const { email, password } of logins) {
    const usersResponse = await fetch(
      `${url}/admin/realms/beabee/users?exact=true&email=${encodeURIComponent(email)}`,
      { headers }
    );
    const users: KeycloakUser[] = await usersResponse.json();
    for (const { id } of users) {
      const response = await fetch(
        `${url}/admin/realms/beabee/users/${id}/reset-password`,
        {
          method: 'PUT',
          headers,
          body: JSON.stringify({
            type: 'password',
            value: password,
            temporary: false,
          }),
        }
      );
      if (!response.ok) {
        throw new Error(
          `Keycloak refused the password of ${email}: ${response.status}`
        );
      }
    }
  }
}
