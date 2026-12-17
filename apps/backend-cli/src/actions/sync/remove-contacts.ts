import { NewsletterStatus } from '@beabee/beabee-common';
import { runApp } from '@beabee/core/server';
import {
  contactSyncBulkService,
  contactsService,
  idpService,
  newsletterBulkService,
} from '@beabee/core/services';

import type { SyncRemoveContactsArgs } from '../../types/sync.js';

/**
 * Remove every contact from the given services' providers, in batches where
 * the provider takes them. The contacts themselves stay
 */
export const removeContacts = async ({
  from,
  danger,
}: SyncRemoveContactsArgs): Promise<void> => {
  await runApp(async () => {
    const contacts = await contactsService.find({
      relations: { newsletter: true, contribution: true },
    });
    const verb = danger ? 'Removing' : 'Would remove';
    let failed = 0;

    if (
      from.includes('newsletter-service') &&
      newsletterBulkService.isEnabled
    ) {
      const members = contacts.filter(
        (contact) => contact.newsletter.status !== NewsletterStatus.None
      );
      console.log(`${verb} ${members.length} newsletter member(s)`);
      if (danger) {
        failed += await newsletterBulkService.archiveContacts(members);
      }
    }

    if (
      from.includes('contact-sync-service') &&
      contactSyncBulkService.isEnabled
    ) {
      console.log(`${verb} ${contacts.length} contact sync record(s)`);
      if (danger) {
        const failures = await contactSyncBulkService.deleteContacts(contacts);
        for (const failure of failures) {
          console.error(
            `Failed to remove ${failure.contactId}: ${failure.error}`
          );
        }
        failed += failures.length;
      }
    }

    if (from.includes('idp') && idpService.isEnabled) {
      const linked = contacts.filter((contact) => contact.idpSubject);
      console.log(`${verb} ${linked.length} identity provider account(s)`);
      if (danger) {
        for (const contact of linked) {
          await idpService.permanentlyDeleteContact(contact);
        }
      }
    }

    if (failed > 0) {
      process.exitCode = 1;
    }
  });
};
