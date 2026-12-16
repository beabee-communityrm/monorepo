import { CONTACT_MFA_TYPE, LOGIN_CODES } from '@beabee/beabee-common';
import config from '@beabee/core/config';
import { getRepository } from '@beabee/core/database';
import { UnauthorizedError } from '@beabee/core/errors';
import { log as mainLogger } from '@beabee/core/logging';
import { Contact } from '@beabee/core/models';
import ContactMfaService from '@beabee/core/services/ContactMfaService';
import ContactsService from '@beabee/core/services/ContactsService';
import type { ContactMfaSecure } from '@beabee/core/type';
import { generatePassword, isValidPassword } from '@beabee/core/utils/auth';

import passport from 'passport';
import passportLocal from 'passport-local';

import type { LoginData, PassportLocalDoneCallback } from '#type';
import { normalizeEmailAddress } from '#utils/email';
import { maskEmail } from '#utils/log';

const log = mainLogger.child({ app: 'passport-lib' });

// Add support for local authentication in Passport.js
passport.use(
  new passportLocal.Strategy(
    {
      usernameField: 'email',
      passReqToCallback: true,
    },
    async function (
      req: { body: LoginData },
      email: string,
      password: string,
      done: PassportLocalDoneCallback
    ) {
      const token = req.body.token;

      email = normalizeEmailAddress(email);

      const contact = await ContactsService.findOneBy({ email });

      let code = LOGIN_CODES.LOGIN_FAILED;

      // Check if contact for email exists
      if (contact) {
        log.info(
          `Login attempted for "${maskEmail(email)}". Contact ${contact.id} found.`
        );
        code = await isValidPassword(contact.password, password);

        if (code === LOGIN_CODES.LOGGED_IN) {
          // Check MFA
          const mfa = await ContactMfaService.get(contact);
          if (mfa) {
            return loginWithMfa(mfa, contact, password, token, done);
          }

          // User is logged in without 2FA
          await completeLogin(contact, password);
          return done(null, contact, { message: LOGIN_CODES.LOGGED_IN });
        } else {
          await ContactsService.incrementPasswordTries(contact);
        }
      } else {
        log.info(
          `Login attempted for "${maskEmail(email)}". Failed to find contact.`
        );
      }

      log.info(
        `Login attempt failed for ${maskEmail(email)} with code ${code}`
      );

      // Delay by 1 second to slow down password guessing
      await new Promise((resolve) => setTimeout(resolve, 1000));
      return done(null, false, { message: code });
    }
  )
);

/**
 * Clear the failed tries and rehash an outdated password, once the whole
 * login has passed
 * @param contact The contact
 * @param password The contact's correct password
 */
const completeLogin = async (contact: Contact, password: string) => {
  await ContactsService.resetPasswordTries(contact);

  if (contact.password.iterations < config.passwordIterations) {
    await ContactsService.updateContact(contact, {
      password: await generatePassword(password),
    });
  }
};

/**
 * Check if multi factor authentication is enabled and supported
 * @param mfa The multi factor authentication information
 * @param contact The contact
 * @param password The contact's correct password
 * @param token The multi factor authentication token
 * @param done The passport done callback
 */
const loginWithMfa = async (
  mfa: ContactMfaSecure,
  contact: Contact,
  password: string,
  token: string | undefined,
  done: PassportLocalDoneCallback
) => {
  if (mfa.type !== CONTACT_MFA_TYPE.TOTP) {
    log.warning('The user has unsupported 2FA enabled.');
    // We pass the contact to the done callback so the user can be logged in and the 2FA is ignored
    await completeLogin(contact, password);
    return done(null, contact, {
      message: LOGIN_CODES.UNSUPPORTED_2FA,
    });
  }

  // If user has no token, notify client that 2FA is required. This is the
  // login form's first step, so it is no failed try.
  if (!token) {
    return done(new UnauthorizedError(LOGIN_CODES.REQUIRES_2FA), false);
  }

  // Check token..
  const { isValid, delta } = await ContactMfaService.checkToken(
    contact,
    token,
    1
  );

  // .. if invalid notify client. A wrong code counts like a wrong password.
  if (!isValid) {
    await ContactsService.incrementPasswordTries(contact);
    await new Promise((resolve) => setTimeout(resolve, 1000));
    return done(
      new UnauthorizedError(
        LOGIN_CODES.INVALID_TOKEN,
        'Invalid 2FA token' + delta ? ` (delta: ${delta})` : ''
      ),
      false
    );
  }

  // Looks good, return user
  await completeLogin(contact, password);
  return done(null, contact, { message: LOGIN_CODES.LOGGED_IN });
};

// Passport.js serialise user function
passport.serializeUser(function (data, done) {
  done(null, (data as Contact).id);
});

// Passport.js deserialise user function
passport.deserializeUser(async function (data, done) {
  try {
    if (typeof data === 'string') {
      const contact = await ContactsService.findOneBy({ id: data });
      if (contact) {
        // Debounce last seen updates, we don't need to know to the second
        const now = new Date();
        if (!contact.lastSeen || +now - +contact.lastSeen > 60000) {
          // Don't use ContactsService.updateContact to avoid overhead
          await getRepository(Contact).update(contact.id, { lastSeen: now });
          contact.lastSeen = now;
        }

        return done(null, contact);
      }
    }
    done(null, false);
  } catch (err) {
    done(err);
  }
});

export default passport;
