import { DuplicateEmailError } from '@beabee/core/errors';
import { Contact } from '@beabee/core/models';
import ContactsService from '@beabee/core/services/ContactsService';
import { canChangeCredentials } from '@beabee/core/utils/auth';
import { normalizeEmailAddress } from '@beabee/core/utils/email';
import { wrapAsync } from '@beabee/core/utils/express';

import express, { type Express, type Request, type Response } from 'express';
import { fileURLToPath } from 'node:url';
import path from 'path';

import { hasSchema } from '#core/middleware';

import _schemas from './schemas.json' with { type: 'json' };

const { updateProfileSchema } = _schemas;

const __dirname = path.dirname(fileURLToPath(import.meta.url));

const app: Express = express();

app.set('views', __dirname + '/views');

app.get('/', (req: Request, res: Response) => {
  res.render('index', { member: req.model });
});

app.post(
  '/',
  [hasSchema(updateProfileSchema).orFlash],
  wrapAsync(async (req: Request, res: Response) => {
    const {
      body: {
        email,
        firstname,
        lastname,
        delivery_optin,
        delivery_line1,
        delivery_line2,
        delivery_city,
        delivery_postcode,
      },
    } = req;
    const contact = req.model as Contact;

    if (
      normalizeEmailAddress(email) !== contact.email &&
      !canChangeCredentials(req.user?.id, req.user?.activeRoles ?? [], contact)
    ) {
      req.flash('error', '403');
      res.redirect(req.originalUrl);
      return;
    }

    try {
      await ContactsService.updateContact(contact, {
        email,
        firstname,
        lastname,
      });
      await ContactsService.updateContactProfile(contact, {
        deliveryOptIn: delivery_optin,
        deliveryAddress: delivery_optin
          ? {
              line1: delivery_line1,
              line2: delivery_line2,
              city: delivery_city,
              postcode: delivery_postcode,
            }
          : null,
      });
    } catch (error) {
      if (error instanceof DuplicateEmailError) {
        req.flash('danger', 'email-duplicate');
      } else {
        throw error;
      }
    }

    res.redirect(req.originalUrl);
  })
);

export default app;
