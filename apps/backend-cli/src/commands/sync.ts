import type { CommandModule } from 'yargs';

import {
  SYNC_NEWSLETTER_RECONCILE_TESTS,
  SYNC_PAYMENT_SERVICE_RECONCILE_TESTS,
  SYNC_REMOVE_CONTACTS_SERVICES,
} from '../constants/sync.js';
import { coerceToDate } from '../utils/coerce.js';

export const syncCommand: CommandModule = {
  command: 'sync',
  describe: 'Synchronization commands',
  builder: (yargs) =>
    yargs
      .command({
        command: 'newsletter-service',
        describe: 'Sync data with the newsletter service',
        builder: (yargs) =>
          yargs
            .command({
              command: 'active-member-tag',
              describe:
                'Remove expired active member tags from the newsletter service',
              builder: (yargs) =>
                yargs
                  .option('since', {
                    type: 'string',
                    description:
                      'Sync changes since date or duration (ISO format)',
                    coerce: coerceToDate,
                    demandOption: true,
                  })
                  .option('until', {
                    type: 'string',
                    description:
                      'Sync changes until date or duration (ISO format)',
                    coerce: coerceToDate,
                    default: () => new Date(),
                  })
                  .option('danger', {
                    type: 'boolean',
                    description:
                      'Make the changes; without this flag the command only reports what it would do',
                    default: false,
                  }),
              handler: async (argv) => {
                const { syncActiveMemberTag } =
                  await import('../actions/sync/newsletters/active-member-tag.js');
                return syncActiveMemberTag(argv);
              },
            })
            .command({
              command: 'reconcile',
              describe: 'Reconcile changes from the newsletter service',
              builder: (yargs) =>
                yargs
                  .option('danger', {
                    type: 'boolean',
                    description:
                      'Make the changes; without this flag the command only reports what it would do',
                    default: false,
                  })
                  .option('report', {
                    type: 'boolean',
                    description: 'Generate a report of the differences found',
                    default: false,
                  })
                  .option('fix', {
                    type: 'array',
                    description: 'The data to check and fix',
                    choices: SYNC_NEWSLETTER_RECONCILE_TESTS,
                    demandOption: true,
                  })
                  .option('since', {
                    type: 'string',
                    description:
                      'Sync changes since date or duration (ISO format)',
                    coerce: coerceToDate,
                  })
                  .option('until', {
                    type: 'string',
                    description:
                      'Sync changes until date or duration (ISO format)',
                    coerce: coerceToDate,
                  }),
              handler: async (argv) => {
                const { reconcile } =
                  await import('../actions/sync/newsletters/reconcile.js');
                return reconcile(argv);
              },
            })
            .command({
              command: 'clear-pending-status',
              describe:
                'Remove pending status from contacts that no longer exist on the newsletter service',
              builder: (yargs) =>
                yargs.option('danger', {
                  type: 'boolean',
                  description:
                    'Make the changes; without this flag the command only reports what it would do',
                  default: false,
                }),
              handler: async (argv) => {
                const { clearPendingStatus } =
                  await import('../actions/sync/newsletters/clear-pending-status.js');
                return clearPendingStatus(argv);
              },
            })
            .command({
              command: 'refresh-cached-groups',
              describe:
                'Refresh the newsletter groups cached in the database from the newsletter service',
              builder: (yargs) =>
                yargs.option('danger', {
                  type: 'boolean',
                  description:
                    'Make the changes; without this flag the command only reports what it would do',
                  default: false,
                }),
              handler: async (argv) => {
                const { refreshCachedGroups } =
                  await import('../actions/sync/newsletters/refresh-cached-groups.js');
                return refreshCachedGroups(argv);
              },
            }),
        handler: () => {},
      })
      .command({
        command: 'contact-sync-service',
        describe: 'Sync data with the contact sync service',
        builder: (yargs) =>
          yargs.command({
            command: 'push',
            describe:
              'Push contacts to the contact sync service, all of them by default',
            builder: (yargs) =>
              yargs
                .option('contactIds', {
                  type: 'array',
                  string: true,
                  description: 'Push specific contact IDs only',
                })
                .option('danger', {
                  type: 'boolean',
                  description:
                    'Make the changes; without this flag the command only reports what it would do',
                  default: false,
                }),
            handler: async (argv) => {
              const { pushContacts } =
                await import('../actions/sync/contact-sync-service/push.js');
              return pushContacts(argv);
            },
          }),
        handler: () => {},
      })
      .command({
        command: 'remove-contacts',
        describe:
          "Remove every contact from the given services' providers: newsletter members are archived, contact sync records and identity provider accounts deleted",
        builder: (yargs) =>
          yargs
            .option('from', {
              type: 'array',
              description: 'The services to remove the contacts from',
              choices: SYNC_REMOVE_CONTACTS_SERVICES,
              demandOption: true,
            })
            .option('danger', {
              type: 'boolean',
              description:
                'Make the changes; without this flag the command only reports what it would do',
              default: false,
            }),
        handler: async (argv) => {
          const { removeContacts } =
            await import('../actions/sync/remove-contacts.js');
          return removeContacts(argv);
        },
      })
      .command({
        command: 'segments',
        describe: 'Process segment memberships',
        builder: (yargs) =>
          yargs
            .option('segmentId', {
              type: 'string',
              description: 'Process specific segment ID',
              required: true,
            })
            .option('danger', {
              type: 'boolean',
              description:
                'Make the changes; without this flag the command only reports what it would do',
              default: false,
            }),
        handler: async (argv) => {
          const { syncSegments } = await import('../actions/sync/segments.js');
          return syncSegments(argv);
        },
      })
      .command({
        command: 'payment-service',
        describe: 'Sync data with the payment service',
        builder: (yargs) =>
          yargs.command({
            command: 'reconcile',
            describe:
              'Reconcile subscriptions and payments with the payment service',
            builder: (yargs) =>
              yargs
                .option('danger', {
                  type: 'boolean',
                  description:
                    'Make the changes; without this flag the command only reports what it would do',
                  default: false,
                })
                .option('report', {
                  type: 'boolean',
                  description:
                    'Generate a report of the payment differences found',
                  default: false,
                })
                .option('contactIds', {
                  type: 'array',
                  string: true,
                  description: 'Reconcile data for specific contact IDs',
                })
                .option('fix', {
                  type: 'array',
                  description: 'The data to check and fix',
                  choices: SYNC_PAYMENT_SERVICE_RECONCILE_TESTS,
                  demandOption: true,
                })
                .option('since', {
                  type: 'string',
                  description:
                    'Check payments created since date or duration (ISO format)',
                  coerce: coerceToDate,
                })
                .option('until', {
                  type: 'string',
                  description:
                    'Check payments created until date or duration (ISO format)',
                  coerce: coerceToDate,
                }),
            handler: async (argv) => {
              const { reconcile } =
                await import('../actions/sync/payment-service/reconcile.js');
              return reconcile(argv);
            },
          }),
        handler: () => {},
      })
      .demandCommand(1),
  handler: () => {},
};
