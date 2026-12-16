import { runApp } from '@beabee/core/server';
import { contactsService } from '@beabee/core/services/ContactsService';
import { newsletterService } from '@beabee/core/services/NewsletterService';

import { In } from 'typeorm';

import { SyncNewsletterPushArgs } from '../../../types/sync.js';

/**
 * Push the given contacts' newsletter state to the newsletter provider, one
 * at a time, as a change to each contact would. Contacts without a
 * newsletter status are left out by the provider
 */
export const pushNewsletterContacts = async (
  args: SyncNewsletterPushArgs
): Promise<void> => {
  await runApp(async () => {
    if (!newsletterService.isEnabled) {
      console.error(
        'No newsletter provider configured, set BEABEE_NEWSLETTER_PROVIDER first'
      );
      process.exitCode = 1;
      return;
    }

    const contacts = await contactsService.find({
      where: { id: In(args.contactIds) },
    });
    console.log(`Pushing ${contacts.length} contact(s)`);
    if (!args.danger) return;

    let failed = 0;
    for (const contact of contacts) {
      try {
        await newsletterService.upsertContact(contact);
      } catch (error) {
        console.error(`Failed to push ${contact.id}: ${error}`);
        failed++;
      }
    }

    console.log(
      `Pushed ${contacts.length - failed} contact(s), ${failed} failed`
    );
    if (failed > 0) {
      process.exitCode = 1;
    }
  });
};
