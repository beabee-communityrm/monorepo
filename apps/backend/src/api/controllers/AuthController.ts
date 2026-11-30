import {
  LOGIN_CODES,
  RESET_SECURITY_FLOW_TYPE,
  RoleType,
  RoleTypes,
} from '@beabee/beabee-common';
import config from '@beabee/core/config';
import { getRepository } from '@beabee/core/database';
import {
  NotFoundError,
  OidcLoginDeniedError,
  UnauthorizedError,
} from '@beabee/core/errors';
import {
  LOGIN_URI,
  completeOidcLogin,
  getOidcLogoutUrl,
  isOidcEnabled,
  revokeOidcRefreshToken,
  startOidcLogin,
} from '@beabee/core/lib/oidc';
import passport from '@beabee/core/lib/passport';
import { sealRefreshToken } from '@beabee/core/lib/site-login-cookie';
import { log as mainLogger } from '@beabee/core/logging';
import { Contact, ContactRole } from '@beabee/core/models';
import ContactsService from '@beabee/core/services/ContactsService';
import IdpService from '@beabee/core/services/IdpService';
import ResetSecurityFlowService from '@beabee/core/services/ResetSecurityFlowService';
import { AuthInfo, PassportLoginInfo } from '@beabee/core/type';
import { isValidNextUrl } from '@beabee/core/utils/url';

import { isUUID } from 'class-validator';
import { Request, Response } from 'express';
import {
  Body,
  Get,
  HttpError,
  JsonController,
  OnUndefined,
  Param,
  Post,
  QueryParams,
  Req,
  Res,
  UseBefore,
} from 'routing-controllers';

import { CurrentAuth } from '#api/decorators/CurrentAuth';
import { RateLimit } from '#api/decorators/RateLimit';
import {
  GetAuthInfoDto,
  LoginDto,
  LogoutCallbackDto,
  LogoutResultDto,
  NextOptsDto,
  OidcLoginOptsDto,
} from '#api/dto';
import { authTransformer } from '#api/transformers';
import {
  assertOidcAuthEnabled,
  assertPasswordAuthEnabled,
  clearIdpSessionCookie,
  clearSiteLoginCookie,
  consumeDirectLoginGrant,
  hasFreshIdpSession,
  login,
  refreshSiteLogin,
  revokeSiteLoginRefreshToken,
  setIdpSessionCookie,
  setSiteLoginCookie,
} from '#api/utils/auth';

const log = mainLogger.child({ app: 'auth-controller' });

/**
 * Where to send the browser after a login: next was validated on
 * /auth/login, so it is an internal path, which needs the audience, or an
 * absolute URL on a trusted origin
 */
function resolveNext(next = '/'): string {
  return isValidNextUrl(next) ? config.audience + next : next;
}

@JsonController('/auth')
export class AuthController {
  @OnUndefined(204)
  @Post('/login')
  @UseBefore(
    // 10 logins per minute per IP
    RateLimit({
      guest: { points: 10, duration: 60, keyPrefix: 'login' },
      user: { points: 10, duration: 60, keyPrefix: 'login' },
    })
  )
  async login(
    @Req() req: Request,
    @Res() res: Response,
    /** Just used for validation (`email`, `password` and `req.data.token` are in passport strategy) */
    @Body() _: LoginDto
  ): Promise<void> {
    assertPasswordAuthEnabled();

    const user = await new Promise<Contact>((resolve, reject) => {
      passport.authenticate(
        'local',
        async (
          err: null | HttpError | UnauthorizedError,
          user: Contact | false,
          info?: PassportLoginInfo
        ) => {
          // Forward HTTP errors
          if (err) {
            if (err instanceof HttpError) {
              return reject(err);
            }
          }

          // Unknown errors. Only a locked account gets its own code, so a
          // wrong password and an unknown address look the same.
          if (err || !user) {
            return reject(
              new UnauthorizedError(
                info?.message === LOGIN_CODES.LOCKED
                  ? LOGIN_CODES.LOCKED
                  : LOGIN_CODES.LOGIN_FAILED,
                info?.message
              )
            );
          }

          // Looks good, return user
          resolve(user);
        }
      )(req, res);
    });

    // If there is no error thrown, login
    await login(req, user); // Why do we have to login after authenticate?
  }

  /**
   * Ends the beabee session. Under OIDC login the response carries the
   * identity provider's logout URL for the client to navigate to, because
   * the IdP session would otherwise log the member straight back in.
   */
  @OnUndefined(204)
  @Post('/logout')
  async logout(
    @Req() req: Request,
    @Res() res: Response
  ): Promise<LogoutResultDto | undefined> {
    const { idToken, refreshToken } = req.session;
    await new Promise<void>((resolve, reject) =>
      req.logout((err) => {
        if (err) reject(err);
        else resolve();
      })
    );
    clearSiteLoginCookie(res);
    clearIdpSessionCookie(res);

    if (isOidcEnabled()) {
      await new Promise<void>((resolve) =>
        req.session.destroy(() => resolve())
      );
      await revokeSiteLoginRefreshToken(refreshToken);
      // Only a session that came through the OIDC callback has an IdP
      // session to end; anything else is done with the 204
      if (idToken) {
        return { redirectUrl: await getOidcLogoutUrl(idToken) };
      }
    }
  }

  /**
   * Browser-facing OIDC login: redirects to the identity provider. The GET
   * routes below return the response so routing-controllers treats it as
   * handled instead of serialising it as JSON.
   */
  @Get('/login')
  async oidcLogin(
    @Req() req: Request,
    @Res() res: Response,
    @CurrentAuth({ required: false }) auth: AuthInfo,
    @QueryParams() { next, action, prompt, flow }: OidcLoginOptsDto
  ): Promise<Response> {
    assertOidcAuthEnabled();
    let contact = auth.contact;
    // setupCredential sets a credential without asking for the current one,
    // so a session is not enough: it needs the Reset Security Flow of a set
    // or reset password link, which names the contact. A link that is no
    // longer valid leaves an ordinary login.
    let resetFlow = false;
    if (action === 'setupCredential') {
      const rpFlow = flow ? await ResetSecurityFlowService.get(flow) : null;
      if (rpFlow?.type === RESET_SECURITY_FLOW_TYPE.PASSWORD) {
        contact = rpFlow.contact;
        resetFlow = true;
      } else {
        action = undefined;
      }
    }
    // directLogin needs a Login Grant. Without one, a member who is logged
    // in continues to next and anyone else gets an ordinary login.
    if (
      action === 'directLogin' &&
      !(contact && consumeDirectLoginGrant(req, contact))
    ) {
      if (contact) {
        res.redirect(resolveNext(next));
        return res;
      }
      action = undefined;
    }
    if (action && !contact) {
      throw new UnauthorizedError();
    }

    // Adding a login method is as sensitive as removing one, so it needs a
    // login from the last two hours, and one the browser still holds at
    // the IdP: the pages behind the actions work on that session. A fresh
    // login provides both and returns here. Not for setupCredential, whose
    // member cannot log in, nor directLogin, which shows no IdP page.
    if (
      action &&
      action !== 'setupCredential' &&
      action !== 'directLogin' &&
      !hasFreshIdpSession(req)
    ) {
      const back = new URL(LOGIN_URI);
      back.searchParams.set('action', action);
      if (next) back.searchParams.set('next', next);
      next = back.pathname + back.search;
      action = undefined;
      prompt = 'login';
    }

    try {
      // Accounts use the email as login name at both providers
      const loginHint =
        contact && prompt === 'login' ? contact.email : undefined;
      const { url, loginState } = await startOidcLogin(next, prompt, loginHint);
      req.session.oidc = { ...loginState, resetFlow };
      res.redirect(
        action && contact
          ? await IdpService.resolveLoginUrl(url, contact, action)
          : url
      );
      return res;
    } catch (err) {
      log.error('OIDC login failed to start', err);
      res.redirect(
        `${config.audience}/auth/login-error?code=${LOGIN_CODES.LOGIN_FAILED}`
      );
      return res;
    }
  }

  /**
   * Renews the website login cookie from the session's refresh token, so
   * the browser never goes to the IdP. Without a token the IdP still
   * accepts, the cookie is cleared. Either way the browser continues to next.
   */
  @Get('/refresh')
  async oidcRefresh(
    @Req() req: Request,
    @Res() res: Response,
    @QueryParams() { next }: NextOptsDto
  ): Promise<Response> {
    assertOidcAuthEnabled();

    try {
      const idToken = config.siteLogin ? await refreshSiteLogin(req) : null;
      if (idToken) {
        setSiteLoginCookie(res, idToken);
      } else {
        clearSiteLoginCookie(res);
      }
    } catch (err) {
      log.error('Site login refresh failed', err);
      clearSiteLoginCookie(res);
    }
    res.redirect(resolveNext(next));
    return res;
  }

  /**
   * OIDC callback: exchanges the authorization code and logs in the contact
   * linked to the identity provider subject.
   */
  @Get('/callback')
  async oidcCallback(
    @Req() req: Request,
    @Res() res: Response
  ): Promise<Response> {
    assertOidcAuthEnabled();

    const loginState = req.session.oidc;
    delete req.session.oidc;

    try {
      if (!loginState) {
        throw new Error('No OIDC login in progress for this session');
      }

      const { subject, idToken, refreshToken, authTime } =
        await completeOidcLogin(
          new URL(req.originalUrl, config.audience).search,
          loginState
        );

      const contact = await ContactsService.findOneBy({ idpSubject: subject });
      if (!contact) {
        log.info(`OIDC login for unlinked subject ${subject}`);
        clearSiteLoginCookie(res);
        if (refreshToken) {
          await revokeOidcRefreshToken(refreshToken);
        }
        // End the IdP session on the way to the error page, otherwise the
        // next login attempt lands on the same error without a login form
        res.redirect(
          await getOidcLogoutUrl(
            idToken,
            `/auth/login-error?code=${LOGIN_CODES.UNLINKED_ACCOUNT}`
          )
        );
        return res;
      }

      // The member has set their credential, so the link has done its job
      if (loginState.resetFlow) {
        await ResetSecurityFlowService.deleteAll(contact);
      }

      // Regenerates the session, dropping the pre-login state
      await login(req, contact);
      req.session.idToken = idToken;
      setIdpSessionCookie(res);
      if (idToken) {
        setSiteLoginCookie(res, idToken);
      }
      if (config.siteLogin && refreshToken) {
        req.session.refreshToken = sealRefreshToken(refreshToken);
      }
      // An IdP that omits auth_time still re-authenticated on prompt=login
      req.session.authTime =
        authTime ??
        (loginState.prompt === 'login'
          ? Math.floor(Date.now() / 1000)
          : undefined);

      res.redirect(resolveNext(loginState.next));
      return res;
    } catch (err) {
      if (err instanceof OidcLoginDeniedError) {
        log.info(err.message);
      } else {
        log.error('OIDC login failed', err);
      }
      clearSiteLoginCookie(res);
      res.redirect(
        `${config.audience}/auth/login-error?code=${LOGIN_CODES.LOGIN_FAILED}`
      );
      return res;
    }
  }

  /**
   * Browser-facing logout for plain links: ends the beabee session and,
   * under OIDC login, the identity provider session (RP-initiated logout).
   * next travels through the IdP as the end-session state and comes back
   * on /auth/logout/callback.
   */
  @Get('/logout')
  async browserLogout(
    @Req() req: Request,
    @Res() res: Response,
    @QueryParams() { next }: NextOptsDto
  ): Promise<Response> {
    const { idToken, refreshToken } = req.session;

    await new Promise<void>((resolve, reject) =>
      req.logout((err) => (err ? reject(err) : resolve()))
    );
    await new Promise<void>((resolve) => req.session.destroy(() => resolve()));
    await revokeSiteLoginRefreshToken(refreshToken);
    clearSiteLoginCookie(res);

    res.redirect(
      isOidcEnabled()
        ? await getOidcLogoutUrl(idToken, next)
        : resolveNext(next)
    );
    return res;
  }

  /**
   * Where the identity provider sends the browser after logout. The state is
   * the next from /auth/logout, validated again since it comes back through
   * the browser.
   */
  @Get('/logout/callback')
  async logoutCallback(
    @Res() res: Response,
    @QueryParams() { state }: LogoutCallbackDto
  ): Promise<Response> {
    res.redirect(resolveNext(state));
    return res;
  }

  @Get('/info')
  async getAuthInfo(
    @CurrentAuth({ required: false }) auth: AuthInfo
  ): Promise<GetAuthInfoDto> {
    return authTransformer.convert(auth);
  }
}
