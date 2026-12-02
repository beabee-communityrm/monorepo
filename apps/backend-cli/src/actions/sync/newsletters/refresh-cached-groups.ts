import { log as mainLogger } from '@beabee/core/logging';
import { runApp } from '@beabee/core/server';
import { newsletterService } from '@beabee/core/services';

import { SyncDangerArgs } from '../../../types/sync.js';

const log = mainLogger.child({ app: 'sync-newsletter-refresh-cached-groups' });

export const refreshCachedGroups = async ({
  danger,
}: SyncDangerArgs): Promise<void> => {
  if (!newsletterService.isEnabled) {
    log.info('No newsletter provider is configured, nothing to sync');
    return;
  }

  await runApp(async () => {
    log.info('Refreshing cached newsletter groups');

    if (!danger) {
      log.info('DRY RUN - No changes will actually be made');
    }

    const { groupChanges } =
      await newsletterService.refreshNewsletterGroups(!danger);

    if (groupChanges.length === 0) {
      log.info('✅ Newsletter group cache is up to date, no changes required');
      return;
    }

    log.info(`ℹ️ Updated cached groups with ${groupChanges.length} changes:`);
    for (const change of groupChanges) {
      log.info(`- ${change.action}: ${change.label} (${change.id})`);
    }
  });
};
