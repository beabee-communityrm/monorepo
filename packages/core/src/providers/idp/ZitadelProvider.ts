import type {
  GetContactAuthMethodData,
  LoginAction,
} from '@beabee/beabee-common';

import config from '#config/config';
import type { ZitadelIdpConfig } from '#config/config';
import { log as mainLogger } from '#logging';
import type { Contact } from '#models/index';
import { optionsService } from '#services/OptionsService';
import type {
  EmailSmtpSettings,
  IdpBranding,
  IdpLoginAction,
  IdpOidcClient,
  IdpProvider,
  IdpSetupSettings,
} from '#type/index';
import { maskEmail } from '#utils/log';

const log = mainLogger.child({ app: 'zitadel-idp-provider' });

// The Actions v2 target that asks beabee for extra token claims (Site
// Login), bound to the function that runs before the ID token's claims are set
const CLAIMS_TARGET_NAME = 'beabee-claims';
const CLAIMS_FUNCTION = 'preuserinfo';
const CLAIMS_ENDPOINT = `${config.webhookUrl}/webhook/zitadel/claims`;

interface ZitadelTarget {
  id: string;
  name: string;
  endpoint: string;
  signingKey?: string;
}

class ZitadelApiError extends Error {
  /** gRPC status code from the response body, 9 = FAILED_PRECONDITION */
  readonly code: number | undefined;

  constructor(method: string, path: string, status: number, body: string) {
    super(`Zitadel API error: ${method} ${path} returned ${status}: ${body}`);
    try {
      this.code = JSON.parse(body).code;
    } catch {
      this.code = undefined;
    }
  }
}

interface ZitadelEmailProvider {
  id: string;
  state: string;
  smtp?: object;
}

interface ZitadelOidcApp {
  id: string;
  oidcConfig: {
    clientId: string;
    redirectUris?: string[];
    postLogoutRedirectUris?: string[];
  } & Record<string, unknown>;
}

/** Any app in a project; only OIDC apps carry an oidcConfig */
type ZitadelApp = Pick<ZitadelOidcApp, 'id'> & Partial<ZitadelOidcApp>;

function sameSet(a: string[] = [], b: string[] = []): boolean {
  const sa = [...a].sort();
  const sb = [...b].sort();
  return sa.length === sb.length && sa.every((v, i) => v === sb[i]);
}

// Login v2 pages that work on the member's existing login session
const LOGIN_V2_PAGES: Record<
  Exclude<LoginAction, 'setupCredential' | 'directLogin'>,
  string
> = {
  changePassword: 'password/change',
  addPasskey: 'passkey/set',
  setupMfa: 'mfa/set',
};

/**
 * Mirrors contacts into a Zitadel virtual instance via the v2 user API,
 * authenticated with a service user's personal access token. Each beabee
 * instance has its own virtual instance, so accounts land in its default
 * organisation and no organisation pinning is needed.
 */
export class ZitadelProvider implements IdpProvider {
  constructor(protected readonly settings: ZitadelIdpConfig['settings']) {}

  // With apiUrl, calls bypass the public ingress and its per-client rate
  // limit; Zitadel then picks the virtual instance from X-Forwarded-Host
  private apiFetch(
    method: string,
    path: string,
    body?: string | FormData,
    headers?: Record<string, string>
  ): Promise<Response> {
    const { url, apiUrl, pat } = this.settings;
    const publicUrl = new URL(url);
    return fetch((apiUrl || url) + path, {
      method,
      headers: {
        ...headers,
        Authorization: `Bearer ${pat}`,
        ...(apiUrl && {
          'X-Forwarded-Host': publicUrl.host,
          'X-Forwarded-Proto': publicUrl.protocol.slice(0, -1),
        }),
      },
      ...(body && { body }),
    });
  }

  private async request<T>(
    method: string,
    path: string,
    body?: object
  ): Promise<T | undefined> {
    const resp = await this.apiFetch(
      method,
      path,
      body && JSON.stringify(body),
      { 'Content-Type': 'application/json' }
    );
    const text = await resp.text();
    if (!resp.ok) {
      throw new ZitadelApiError(method, path, resp.status, text);
    }
    return text ? (JSON.parse(text) as T) : undefined;
  }

  /**
   * The human user payload sent on create and update. Zitadel requires
   * non-empty names (beabee doesn't) and only derives the display name on
   * creation, so both are always set explicitly.
   */
  private humanUser(contact: Contact) {
    return {
      username: contact.email,
      profile: {
        givenName: contact.firstname || contact.email,
        familyName: contact.lastname || '-',
        displayName:
          [contact.firstname, contact.lastname].filter(Boolean).join(' ') ||
          contact.email,
      },
      email: { email: contact.email, isVerified: true },
    };
  }

  async createContact(contact: Contact): Promise<string> {
    log.info(`Create user for ${maskEmail(contact.email)}`);
    const resp = await this.request<{ userId: string }>(
      'POST',
      '/v2/users/human',
      this.humanUser(contact)
    );
    if (!resp?.userId) {
      throw new Error('Zitadel did not return the new user ID');
    }
    return resp.userId;
  }

  async updateContact(
    subject: string,
    contact: Contact,
    updates: Partial<Contact>
  ): Promise<void> {
    if (!(updates.email || updates.firstname || updates.lastname)) {
      log.info(
        `Ignoring update for user ${subject}, no account fields changed`
      );
      return;
    }
    log.info(`Update user ${subject}`);
    await this.request(
      'PUT',
      `/v2/users/human/${subject}`,
      this.humanUser(contact)
    );
  }

  async unlockContact(subject: string): Promise<boolean> {
    try {
      await this.request('POST', `/v2/users/${subject}/unlock`, {});
      return true;
    } catch (err) {
      // Zitadel refuses to unlock an account that is not locked
      if (err instanceof ZitadelApiError && err.code === 9) {
        return false;
      }
      throw err;
    }
  }

  async permanentlyDeleteContact(subject: string): Promise<void> {
    log.info(`Delete user ${subject}`);
    await this.request('DELETE', `/v2/users/${subject}`);
  }

  // Zitadel rejects an update that changes nothing with a precondition
  // failure whose message is localised, but setup must be re-runnable
  private async put(
    path: string,
    body: object,
    name = `${path.split('/').pop()} policy`
  ): Promise<void> {
    log.info(`Update ${name}`);
    try {
      await this.request('PUT', path, body);
    } catch (err) {
      if (!(err instanceof ZitadelApiError && err.code === 9)) {
        throw err;
      }
      log.info(`${name} unchanged`);
    }
  }

  private async uploadAsset(path: string, file: Blob): Promise<void> {
    const body = new FormData();
    body.append('file', file);
    const resp = await this.apiFetch('POST', path, body);
    if (!resp.ok) {
      throw new Error(
        `Zitadel API error: POST ${path} returned ${resp.status}: ${await resp.text()}`
      );
    }
  }

  async setup(settings: IdpSetupSettings): Promise<void> {
    const resp = await this.request<{ policy: object }>(
      'GET',
      '/admin/v1/policies/login'
    );
    if (!resp?.policy) {
      throw new Error('Zitadel did not return the login policy');
    }
    // Members join through beabee, so Login v2 must not offer its own
    // registration
    await this.put('/admin/v1/policies/login', {
      ...resp.policy,
      defaultRedirectUri: settings.defaultRedirectUri,
      ignoreUnknownUsernames: true,
      allowRegister: false,
    });
    await this.put('/admin/v1/policies/notification', {
      passwordChange: false,
    });
    // Zitadel locks the account until an operator unlocks it (user unlock),
    // so the limits are loose enough for a member who mistypes
    await this.put('/admin/v1/policies/password/lockout', {
      maxPasswordAttempts: 10,
      maxOtpAttempts: 5,
    });
    // Members log in with their email address, which Login v2 calls a login
    // name; the wording is merged into Login v2's own texts
    for (const [locale, texts] of Object.entries(settings.texts)) {
      await this.put(
        '/v2/settings/hosted_login_translation',
        {
          instance: true,
          locale,
          translations: {
            loginname: { labels: { loginname: texts.loginName } },
          },
        },
        `login texts (${locale})`
      );
    }
    if (settings.email) {
      await this.updateEmailProvider(settings.email);
    }
    // A virtual instance's issuer is its URL, so a different issuer means
    // the client is registered elsewhere
    if (settings.oidcClient?.issuer === this.settings.url) {
      await this.updateOidcClient(settings.oidcClient);
    } else if (settings.oidcClient) {
      log.info(
        `Skipping OIDC client ${settings.oidcClient.clientId}, registered at ${settings.oidcClient.issuer}`
      );
    }
    // Only the website login reads the claim; without it the target would
    // make Zitadel call beabee on every token for nothing
    if (config.siteLogin) {
      await this.updateClaimsTarget();
    }
  }

  /**
   * Point the instance's notifications at beabee's email account. Zitadel
   * sends through its one active provider, so an existing SMTP provider is
   * updated in place and a new one activated.
   */
  private async updateEmailProvider(email: EmailSmtpSettings): Promise<void> {
    const body = {
      senderAddress: email.fromEmail,
      senderName: email.fromName,
      replyToAddress: email.fromEmail,
      host: `${email.host}:${email.port}`,
      user: email.user,
      // tls means TLS on connect with a STARTTLS fallback, without it Zitadel
      // never encrypts, so only a relay on port 25 goes unencrypted
      tls: email.secure || email.port !== 25,
      plain: { password: email.pass },
    };
    const providers = await this.request<{ result?: ZitadelEmailProvider[] }>(
      'POST',
      '/admin/v1/email/_search',
      {}
    );
    let existing = providers?.result?.find((p) => p.smtp);
    if (existing) {
      await this.put(
        `/admin/v1/email/smtp/${existing.id}`,
        body,
        'email provider'
      );
    } else {
      log.info('Create email provider');
      const created = await this.request<{ id: string }>(
        'POST',
        '/admin/v1/email/smtp',
        body
      );
      if (!created?.id) {
        throw new Error('Zitadel did not return the new email provider');
      }
      existing = { id: created.id, state: 'EMAIL_PROVIDER_INACTIVE' };
    }
    if (existing.state !== 'EMAIL_PROVIDER_ACTIVE') {
      log.info('Activate email provider');
      await this.request('POST', `/admin/v1/email/${existing.id}/_activate`);
    }
  }

  /**
   * Register beabee as the target the IdP calls for extra token claims and
   * bind it to the token function. The target is found by name; the call
   * must not block a login when beabee is down, so errors are not fatal.
   * The key Zitadel signs its calls with is kept for the webhook to verify.
   */
  private async updateClaimsTarget(): Promise<void> {
    const targets = await this.request<{ targets?: ZitadelTarget[] }>(
      'POST',
      '/v2/actions/targets/search',
      {}
    );
    let existing = targets?.targets?.find((t) => t.name === CLAIMS_TARGET_NAME);
    if (!existing) {
      log.info(`Create claims target ${CLAIMS_ENDPOINT}`);
      const created = await this.request<{ id: string; signingKey: string }>(
        'POST',
        '/v2/actions/targets',
        {
          name: CLAIMS_TARGET_NAME,
          endpoint: CLAIMS_ENDPOINT,
          timeout: '5s',
          restCall: { interruptOnError: false },
        }
      );
      if (!created?.id || !created.signingKey) {
        throw new Error('Zitadel did not return the new claims target');
      }
      existing = {
        id: created.id,
        name: CLAIMS_TARGET_NAME,
        endpoint: CLAIMS_ENDPOINT,
        signingKey: created.signingKey,
      };
    } else if (existing.endpoint !== CLAIMS_ENDPOINT) {
      log.info(`Update claims target to ${CLAIMS_ENDPOINT}`);
      await this.request('POST', `/v2/actions/targets/${existing.id}`, {
        endpoint: CLAIMS_ENDPOINT,
        restCall: { interruptOnError: false },
      });
    }
    const { signingKey } = existing;
    if (!signingKey) {
      throw new Error('Zitadel did not return the claims target signing key');
    }
    if (signingKey !== optionsService.getText('zitadel-claims-signing-key')) {
      await optionsService.set('zitadel-claims-signing-key', signingKey);
    }
    await this.put('/v2/actions/executions', {
      condition: { function: { name: CLAIMS_FUNCTION } },
      targets: [existing.id],
    });
  }

  /** The app registered with this client ID, across the organisation's projects */
  private async findOidcApp(
    clientId: string
  ): Promise<{ projectId: string; app: ZitadelOidcApp } | undefined> {
    const projects = await this.request<{ result?: { id: string }[] }>(
      'POST',
      '/management/v1/projects/_search',
      {}
    );
    for (const { id: projectId } of projects?.result || []) {
      const apps = await this.request<{ result?: ZitadelApp[] }>(
        'POST',
        `/management/v1/projects/${projectId}/apps/_search`,
        {}
      );
      const app = apps?.result?.find(
        (a): a is ZitadelOidcApp => a.oidcConfig?.clientId === clientId
      );
      if (app) return { projectId, app };
    }
    return undefined;
  }

  /**
   * Keep the client's redirect and post-logout URI lists in line with
   * beabee's routes. Only a differing list is written, as Zitadel rejects a
   * no-op update.
   */
  private async updateOidcClient(client: IdpOidcClient): Promise<void> {
    const found = await this.findOidcApp(client.clientId);
    if (!found) {
      throw new Error(`OIDC client ${client.clientId} not found at the IdP`);
    }
    const current = found.app.oidcConfig;
    if (
      sameSet(current.redirectUris, client.redirectUris) &&
      sameSet(current.postLogoutRedirectUris, client.postLogoutRedirectUris)
    ) {
      log.info(`OIDC client ${client.clientId} URIs unchanged`);
      return;
    }
    log.info(
      `Update OIDC client ${client.clientId} URIs: redirect ${client.redirectUris}, post-logout ${client.postLogoutRedirectUris}`
    );
    // The update replaces the whole config, so the current one is echoed
    // back; Zitadel discards the read-only fields it contains
    await this.request(
      'PUT',
      `/management/v1/projects/${found.projectId}/apps/${found.app.id}/oidc_config`,
      {
        ...current,
        redirectUris: client.redirectUris,
        postLogoutRedirectUris: client.postLogoutRedirectUris,
      }
    );
  }

  async updateBranding(branding: IdpBranding): Promise<void> {
    const colors = branding.theme.colors || {};
    const primary = colors.main || colors.primary;
    await this.put('/admin/v1/policies/label', {
      primaryColor: primary,
      primaryColorDark: primary,
      fontColor: colors.body,
      fontColorDark: colors.body,
      warnColor: colors.danger,
      warnColorDark: colors.danger,
      backgroundColor: colors.white,
      backgroundColorDark: colors.white,
      themeMode: 'THEME_MODE_LIGHT',
      hideLoginNameSuffix: true,
      disableWatermark: true,
    });
    if (branding.logo) {
      log.info('Upload logo');
      for (const asset of ['logo', 'logo/dark', 'icon', 'icon/dark']) {
        await this.uploadAsset(
          `/assets/v1/instance/policy/label/${asset}`,
          branding.logo
        );
      }
    }
    // Colours and assets stay in the preview until activated
    log.info('Activate label policy');
    await this.request('POST', '/admin/v1/policies/label/_activate');
  }

  /**
   * Every Login v2 page accepts the ID of an authorization request and
   * completes that request when the page is done, and identifies the
   * member's session by login name
   */
  async resolveLoginUrl(
    authorizeUrl: string,
    { type, subject }: IdpLoginAction
  ): Promise<string> {
    const authRequestId = await this.startAuthRequest(authorizeUrl);
    const requestId = `oidc_${authRequestId}`;

    switch (type) {
      case 'directLogin':
        return await this.finishWithSession(authRequestId, subject);

      case 'setupCredential': {
        const methods = await this.request<{ authMethodTypes?: string[] }>(
          'GET',
          `/v2/users/${subject}/authentication_methods`
        );
        // Zitadel only invites accounts without a credential. The invite
        // verify page lets the member choose a password or passkey; an
        // account with a credential sets a new password with a reset code.
        return methods?.authMethodTypes?.length
          ? this.loginV2Url('password/set', {
              requestId,
              userId: subject,
              loginName: await this.getLoginName(subject),
              code: await this.createPasswordResetCode(subject),
            })
          : this.loginV2Url('verify', {
              requestId,
              userId: subject,
              code: await this.createInviteCode(subject),
              invite: 'true',
            });
      }

      case 'changePassword':
      case 'addPasskey':
      case 'setupMfa':
        return this.loginV2Url(LOGIN_V2_PAGES[type], {
          requestId,
          loginName: await this.getLoginName(subject),
        });
    }
  }

  private loginV2Url(page: string, params: Record<string, string>): string {
    return `${this.settings.url}/ui/v2/login/${page}?${new URLSearchParams(params)}`;
  }

  /**
   * Zitadel creates the authorization request when the authorize endpoint
   * redirects to Login v2, so following the redirect once yields its ID:
   *
   *   > GET /oauth/v2/authorize?client_id=…&redirect_uri=…&state=…&code_challenge=…
   *   < 302 Location: /ui/v2/login/login?authRequest=V2_393061261941706295
   *
   * Login v2 pages take that ID as `requestId=oidc_V2_…` and complete the
   * request when done, sending the browser to our callback with the code.
   */
  private async startAuthRequest(authorizeUrl: string): Promise<string> {
    const resp = await fetch(authorizeUrl, { redirect: 'manual' });
    const location = resp.headers.get('location') || '';
    const authRequest = new URL(location, authorizeUrl).searchParams.get(
      'authRequest'
    );
    if (!authRequest) {
      throw new Error(
        `Zitadel did not start an authorization request: ${resp.status} ${location}`
      );
    }
    return authRequest;
  }

  /**
   * Complete the authorization request with a session that only identifies
   * the user, so the member gets the callback URL without a login page.
   * Needs IAM_LOGIN_CLIENT; the session carries no authentication factor,
   * so the tokens have no auth_time.
   */
  private async finishWithSession(
    authRequestId: string,
    subject: string
  ): Promise<string> {
    log.info(`Create session for user ${subject}`);
    const session = await this.request<{
      sessionId: string;
      sessionToken: string;
    }>('POST', '/v2/sessions', { checks: { user: { userId: subject } } });
    if (!session?.sessionId) {
      throw new Error('Zitadel did not return the new session');
    }
    const resp = await this.request<{ callbackUrl: string }>(
      'POST',
      `/v2/oidc/auth_requests/${authRequestId}`,
      {
        session: {
          sessionId: session.sessionId,
          sessionToken: session.sessionToken,
        },
      }
    );
    if (!resp?.callbackUrl) {
      throw new Error('Zitadel did not return the callback URL');
    }
    return resp.callbackUrl;
  }

  private async createInviteCode(subject: string): Promise<string> {
    log.info(`Create invite code for user ${subject}`);
    const resp = await this.request<{ inviteCode: string }>(
      'POST',
      `/v2/users/${subject}/invite_code`,
      { returnCode: {} }
    );
    if (!resp?.inviteCode) {
      throw new Error('Zitadel did not return the invite code');
    }
    return resp.inviteCode;
  }

  private async createPasswordResetCode(subject: string): Promise<string> {
    log.info(`Create password reset code for user ${subject}`);
    const resp = await this.request<{ verificationCode: string }>(
      'POST',
      `/v2/users/${subject}/password_reset`,
      { returnCode: {} }
    );
    if (!resp?.verificationCode) {
      throw new Error('Zitadel did not return the password reset code');
    }
    return resp.verificationCode;
  }

  /**
   * Passkeys and security keys carry their own IDs, the password and the
   * authenticator app do not, so the method ID names the removal endpoint
   */
  async listAuthMethods(subject: string): Promise<GetContactAuthMethodData[]> {
    const [types, passkeys, factors] = await Promise.all([
      this.request<{ authMethodTypes?: string[] }>(
        'GET',
        `/v2/users/${subject}/authentication_methods`
      ),
      this.request<{ result?: { id: string; state: string; name: string }[] }>(
        'POST',
        `/v2/users/${subject}/passkeys/_search`,
        {}
      ),
      this.request<{
        result?: { otp?: object; u2f?: { id: string; name: string } }[];
      }>('POST', `/v2/users/${subject}/authentication_factors/_search`, {
        states: ['AUTH_FACTOR_STATE_READY'],
      }),
    ]);

    const methods: GetContactAuthMethodData[] = [];
    if (
      types?.authMethodTypes?.includes('AUTHENTICATION_METHOD_TYPE_PASSWORD')
    ) {
      methods.push({ id: 'password', type: 'password' });
    }
    for (const passkey of passkeys?.result || []) {
      if (passkey.state === 'AUTH_FACTOR_STATE_READY') {
        methods.push({
          id: `passkey-${passkey.id}`,
          type: 'passkey',
          name: passkey.name,
        });
      }
    }
    for (const factor of factors?.result || []) {
      if (factor.otp) {
        methods.push({ id: 'totp', type: 'authenticatorApp' });
      } else if (factor.u2f) {
        methods.push({
          id: `u2f-${factor.u2f.id}`,
          type: 'securityKey',
          name: factor.u2f.name,
        });
      }
    }
    return methods;
  }

  async removeAuthMethod(subject: string, id: string): Promise<void> {
    const [kind, factorId] = id.split('-', 2);
    const path =
      kind === 'totp'
        ? '/totp'
        : kind === 'passkey' && factorId
          ? `/passkeys/${factorId}`
          : kind === 'u2f' && factorId
            ? `/u2f/${factorId}`
            : undefined;
    if (!path) {
      throw new Error(`Login method ${id} cannot be removed`);
    }
    await this.request('DELETE', `/v2/users/${subject}${path}`);
  }

  private async getLoginName(subject: string): Promise<string> {
    const resp = await this.request<{ user: { preferredLoginName: string } }>(
      'GET',
      `/v2/users/${subject}`
    );
    if (!resp?.user.preferredLoginName) {
      throw new Error('Zitadel did not return the login name');
    }
    return resp.user.preferredLoginName;
  }
}
