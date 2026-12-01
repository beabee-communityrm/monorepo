import config from '@beabee/core/config';
import { dataSource } from '@beabee/core/database';
import passport from '@beabee/core/lib/passport';

import _pgSession from 'connect-pg-simple';
import express from 'express';
import session from 'express-session';
import type { Pool } from 'pg';

const pgSession = _pgSession(session);

/**
 * Log a contact out everywhere by deleting their sessions from the store's
 * table, where passport keeps the contact ID
 * @param contactId The contact's ID
 * @param keepSessionId A session to keep, e.g. the one of the request
 */
export async function endSessions(
  contactId: string,
  keepSessionId?: string
): Promise<void> {
  await dataSource.query(
    `DELETE FROM session WHERE sess->'passport'->>'user' = $1 AND sid IS DISTINCT FROM $2`,
    [contactId, keepSessionId ?? null]
  );
}

export default (app: express.Express): void => {
  app.use(
    session({
      name: config.session,
      secret: config.secret,
      cookie: {
        ...config.cookie,
        httpOnly: true,
        sameSite: 'lax',
        maxAge: 267840000,
      },
      saveUninitialized: false,
      store: new pgSession({
        pool: (dataSource.driver as unknown as { master: Pool }).master,
      }),
      resave: false,
      rolling: true,
    })
  );

  // Passport
  app.use(passport.initialize());
  app.use(passport.session());
};
