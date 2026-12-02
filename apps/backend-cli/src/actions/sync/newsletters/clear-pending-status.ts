import { NewsletterStatus } from '@beabee/beabee-common';
import { createQueryBuilder } from '@beabee/core/database';
import { log as mainLogger } from '@beabee/core/logging';
import { Contact } from '@beabee/core/models';
import { runApp } from '@beabee/core/server';
import { newsletterBulkService } from '@beabee/core/services';

import { SyncDangerArgs } from '../../../types/sync.js';

const log = mainLogger.child({ app: 'sync-newsletter-clear-pending-status' });

export async function clearPendingStatus(args: SyncDangerArgs): Promise<void> {
  if (!newsletterBulkService.isEnabled) {
    log.info('No bulk newsletter provider is configured, nothing to sync');
    return;
  }

  await runApp(async () => {
    log.info('📡 Fetching contact lists...');

    const pendingContacts = await createQueryBuilder(Contact, 'contact')
      .innerJoin('contact.newsletter', 'newsletter')
      .where('newsletter.status = :status', {
        status: NewsletterStatus.Pending,
      })
      .getMany();

    if (pendingContacts.length === 0) {
      log.info('✅ No contacts with pending newsletter status found.');
      return;
    }

    const nlContacts = await newsletterBulkService.fetchNewsletterContacts({
      emails: pendingContacts.map((c) => c.email),
    });
    const nlEmailsSet = new Set(nlContacts.map((nc) => nc.email));

    const contactsToUpdate = pendingContacts.filter(
      (contact) => !nlEmailsSet.has(contact.email)
    );

    log.info(`📊 Found ${contactsToUpdate.length} contacts to clear.`);

    if (!args.danger) {
      log.info('DRY RUN - No changes will actually be made');
    }

    log.info('🧹 Clearing pending status for contacts:');
    for (const contact of contactsToUpdate) {
      log.info(`  • ${contact.email}`);
    }

    if (args.danger) {
      await newsletterBulkService.updateContactNlData(
        contactsToUpdate.map((contact) => ({
          contact,
          updates: { status: NewsletterStatus.None, groups: [] },
        }))
      );
    }

    log.info('✅ Done clearing pending statuses.');
  });
}
