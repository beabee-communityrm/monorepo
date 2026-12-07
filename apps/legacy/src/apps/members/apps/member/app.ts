import { RESET_SECURITY_FLOW_TYPE } from '@beabee/beabee-common';
import config from '@beabee/core/config';
import { getRepository } from '@beabee/core/database';
import { Contact, ResetSecurityFlow } from '@beabee/core/models';
import ContactsService from '@beabee/core/services/ContactsService';
import OptionsService from '@beabee/core/services/OptionsService';
import PaymentService from '@beabee/core/services/PaymentService';
import { canChangeCredentials } from '@beabee/core/utils/auth';
import { getContributionDescription } from '@beabee/core/utils/contact';
import { normalizeEmailAddress } from '@beabee/core/utils/email';
import { wrapAsync } from '@beabee/core/utils/express';

import express, { type Express } from 'express';
import { fileURLToPath } from 'node:url';
import path from 'path';

import { isAdmin } from '#core/middleware';
import { AuthenticationStatus, canSuperAdmin } from '#core/utils/auth';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

const app: Express = express();

async function getAvailableTags(): Promise<string[]> {
  return OptionsService.getList('available-tags');
}

app.set('views', __dirname + '/views');

app.use(isAdmin);

app.use(
  wrapAsync(async (req, res, next) => {
    // Bit of a hack to get parent app params
    const uuid = req.allParams.uuid;
    if (typeof uuid !== 'string') return next('route');
    const contact = await ContactsService.findOne({
      where: { id: uuid },
      relations: { profile: true, newsletter: true },
    });
    if (contact) {
      req.model = contact;
      const contribution = await PaymentService.getContribution(contact);
      res.locals.contribution = contribution;
      res.locals.contributionDescription =
        getContributionDescription(contribution);
      res.locals.account = (await PaymentService.getAccounts(contact)).find(
        (a) => a.provider === contribution.provider
      );
      next();
    } else {
      next('route');
    }
  })
);

app.get(
  '/',
  wrapAsync(async (req, res) => {
    const contact = req.model as Contact;
    const availableTags = await getAvailableTags();

    const rpFlow = await getRepository(ResetSecurityFlow).findOne({
      where: { contactId: contact.id },
      order: { date: 'DESC' },
    });

    res.render('index', {
      member: contact,
      rpFlow,
      availableTags,
      password_tries: config.passwordTries,
    });
  })
);

app.post(
  '/',
  wrapAsync(async (req, res) => {
    const contact = req.model as Contact;

    if (
      !req.body.action.startsWith('save-') &&
      canSuperAdmin(req) !== AuthenticationStatus.LOGGED_IN
    ) {
      req.flash('error', '403');
      res.redirect(req.baseUrl);
      return;
    }

    switch (req.body.action) {
      case 'save-about': {
        await ContactsService.updateContactProfile(contact, {
          description: req.body.description || '',
          bio: req.body.bio || '',
        });

        req.flash('success', 'member-updated');
        break;
      }
      case 'save-contact':
        if (
          req.body.email &&
          normalizeEmailAddress(req.body.email) !== contact.email &&
          !canChangeCredentials(
            req.user?.id,
            req.user?.activeRoles ?? [],
            contact
          )
        ) {
          req.flash('error', '403');
          res.redirect(req.baseUrl);
          return;
        }
        await ContactsService.updateContact(contact, {
          email: req.body.email,
        });
        await ContactsService.updateContactProfile(contact, {
          telephone: req.body.telephone || '',
          twitter: req.body.twitter || '',
          preferredContact: req.body.preferred || '',
        });
        req.flash('success', 'member-updated');
        break;
      case 'save-notes':
        await ContactsService.updateContactProfile(contact, {
          notes: req.body.notes,
        });
        req.flash('success', 'member-updated');
        break;
      case 'password-reset':
        await getRepository(ResetSecurityFlow).save({
          contact,
          type: RESET_SECURITY_FLOW_TYPE.PASSWORD,
        });
        req.flash('success', 'member-password-reset-generated');
        break;
      case 'permanently-delete':
        await ContactsService.permanentlyDeleteContact(contact);

        req.flash('success', 'member-permanently-deleted');
        res.redirect('/members');
        return;
    }

    res.redirect(req.baseUrl);
  })
);

export default app;
