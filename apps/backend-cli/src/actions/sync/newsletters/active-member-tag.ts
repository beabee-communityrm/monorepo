import { NewsletterStatus } from '@beabee/beabee-common';
import { getRepository } from '@beabee/core/database';
import { log as mainLogger } from '@beabee/core/logging';
import { ContactRole } from '@beabee/core/models';
import { runApp } from '@beabee/core/server';
import { newsletterBulkService, optionsService } from '@beabee/core/services';

import { Between } from 'typeorm';

import { SyncNewsletterActiveMemberTagArgs } from '../../../types/sync.js';

const log = mainLogger.child({ app: 'sync-newsletter-active-member-tag' });

export const syncActiveMemberTag = async (
  args: SyncNewsletterActiveMemberTagArgs
): Promise<void> => {
  if (!newsletterBulkService.isEnabled) {
    log.info('No bulk newsletter provider is configured, nothing to sync');
    return;
  }

  await runApp(async () => {
    log.info('Fetching contacts', { since: args.since, until: args.until });

    const memberships = await getRepository(ContactRole).find({
      where: {
        type: 'member',
        dateExpires: Between(args.since, args.until),
      },
      relations: { contact: { newsletter: true, contribution: true } },
    });

    log.info(`📊 Got ${memberships.length} memberships`);

    // Filter contacts who are no longer active members but still have a newsletter status
    const inactiveContacts = memberships
      .filter(
        (m) =>
          m.contact.newsletter.status !== NewsletterStatus.None &&
          !m.contact.membership?.isActive
      )
      .map((m) => m.contact);

    const activeMemberTag = optionsService.getText(
      'newsletter-active-member-tag'
    );

    if (!args.danger) {
      log.info('DRY RUN - No changes will actually be made');
    }

    log.info(
      `🧹 Removing active member tag for ${inactiveContacts.length} contacts:`
    );
    for (const contact of inactiveContacts) {
      log.info(`  • ${contact.email}`);
    }

    const failed = args.danger
      ? await newsletterBulkService.removeTagFromContacts(
          inactiveContacts,
          activeMemberTag
        )
      : 0;

    if (failed > 0) {
      log.error(`❌ Removing active member tag failed for ${failed} contacts`);
      process.exitCode = 1;
    } else {
      log.info('✅ Done removing active member tag.');
    }
  });
};
