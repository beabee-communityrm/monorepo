import { NewsletterStatus } from '@beabee/beabee-common';
import { config } from '@beabee/core/config';
import { log as mainLogger } from '@beabee/core/logging';
import { Contact } from '@beabee/core/models';
import { runApp } from '@beabee/core/server';
import {
  contactsService,
  newsletterBulkService,
  optionsService,
} from '@beabee/core/services';
import { NewsletterContact } from '@beabee/core/type';

import {
  SyncNewsletterMismatchTestId,
  SyncNewsletterReconcileArgs,
  SyncNewsletterReconcileTestId,
} from '../../../types/sync.js';

const log = mainLogger.child({ app: 'sync-newsletter-reconcile' });

interface ReconciliationData {
  contactsToUpload: Contact[];
  mismatchesToFix: Mismatch[];
  nlContactsToImport: NewsletterContact[];
}

/**
 * Returns a reliably comparable string representation of the groups list for
 * comparison
 *
 * @param groups A list of groups
 * @returns A comparable string representation of the groups
 */
function groupsList(groups: string[]): string {
  return groups
    .slice()
    .sort((a, b) => (a < b ? -1 : 1))
    .join(',');
}

/** A contact, newsletter contact and a list of their mismatched tests */
type Mismatch = [Contact, NewsletterContact, SyncNewsletterMismatchTestId[]];

/**
 * A test for a specific type of mismatch between local contact data and
 * newsletter contact data.
 */
interface MismatchTest {
  /** Tests whether the contact is mismatched */
  test: (contact: Contact, nlContact: NewsletterContact) => boolean;

  /** Returns a string representation of the mismatch */
  print: (contact: Contact, nlContact: NewsletterContact) => string;

  /** Reconciles the mismatched data, returns how many contacts failed */
  reconcile: (mismatches: Mismatch[]) => Promise<number>;
}

/**
 * The list of tests to check for mismatched contact data.
 */
const mismatchTests: Record<SyncNewsletterMismatchTestId, MismatchTest> = {
  /**
   * Fix mismatched newsletter statuses
   *
   * The local contact's newsletter status does not match the newsletter
   * contact's status. Update local contact statuses.
   * */
  status: {
    test: (contact, nlContact) =>
      contact.newsletter.status !== nlContact.status,
    print: (contact, nlContact) =>
      `status=${contact.newsletter.status}→${nlContact.status}`,
    reconcile: async (mismatchedContacts) => {
      await newsletterBulkService.updateContactNlData(
        mismatchedContacts.map(([contact, nlContact]) => ({
          contact,
          updates: { status: nlContact.status },
        }))
      );
      return 0;
    },
  },
  /**
   * Fix mismatched newsletter groups
   *
   * The local contact's newsletter groups do not match the newsletter
   * contact's groups. Update local contact groups.
   * */
  groups: {
    test: (contact, nlContact) =>
      groupsList(contact.newsletter.groups) !== groupsList(nlContact.groups),
    print: (contact, nlContact) =>
      `groups=[${groupsList(contact.newsletter.groups)}]→[${groupsList(nlContact.groups)}]`,
    reconcile: async (mismatchedContacts) => {
      await newsletterBulkService.updateContactNlData(
        mismatchedContacts.map(([contact, nlContact]) => ({
          contact,
          updates: { groups: nlContact.groups },
        }))
      );
      return 0;
    },
  },
  /**
   * Fix missing or incorrect active member tags
   *
   * The locale contact's active member status does not match the presence of
   * the active member tag on the newsletter contact. Update the tags on the
   * newsletter service.
   * */
  'active-member-tag': {
    test: (contact, nlContact) =>
      !!contact.membership?.isActive !== nlContact.isActiveMember,
    print: (contact) =>
      'active-member-tag=' +
      (contact.membership?.isActive ? 'no->yes' : 'yes->no'),
    reconcile: async (mismatches) => {
      const activeMemberTag = optionsService.getText(
        'newsletter-active-member-tag'
      );
      return await newsletterBulkService.updateContactTags(
        mismatches.map(([c]) => ({
          email: c.email,
          tags: [{ name: activeMemberTag, active: !!c.membership?.isActive }],
        }))
      );
    },
  },
  /**
   * Fix missing or incorrect active user tags
   *
   * The local contact's active user status does not match the presence of
   * the active user tag on the newsletter contact. Update the tags on the
   * newsletter service.
   */
  'active-user-tag': {
    test: (contact, nlContact) =>
      !!contact.password.hash !== nlContact.isActiveUser,
    print: (contact) =>
      'active-user-tag=' + (contact.password.hash ? 'no->yes' : 'yes->no'),
    reconcile: async (mismatches) => {
      const activeUserTag = optionsService.getText(
        'newsletter-active-user-tag'
      );
      return await newsletterBulkService.updateContactTags(
        mismatches.map(([c]) => ({
          email: c.email,
          tags: [{ name: activeUserTag, active: !!c.password.hash }],
        }))
      );
    },
  },
};

function isMismatchTestId(
  id: SyncNewsletterReconcileTestId
): id is SyncNewsletterMismatchTestId {
  return id in mismatchTests;
}

/**
 * Fetch the list of contacts from both local database and newsletter service,
 * and categorize them into:
 * - Contacts that exist only our database and can be uploaded
 * - Contacts that exist only in the newsletter service and should be imported
 * - Contacts that exist in both
 *   - Of those, the contacts with mismatched data that should be fixed

 * A limited reconciliation window can be provided to limit it to contacts
 * that have been changed on the newsletter service within that window.
 *
 * @params argv The command line arguments
 * @returns The reconciliation data
 */
async function fetchContacts(
  argv: SyncNewsletterReconcileArgs
): Promise<ReconciliationData> {
  log.info('📡 Loading local contact list...');
  const contacts = await contactsService.find({
    relations: { newsletter: true, contribution: true },
  });

  if (argv.since || argv.until) {
    log.info(
      `📡 Fetching newsletter contact list updates between ${argv.since?.toISOString()} and ${argv.until?.toISOString()}...`
    );
  } else {
    log.info('📡 Fetching whole newsletter contact list...');
  }
  const nlContacts = await newsletterBulkService.fetchNewsletterContacts({
    updated: { since: argv.since, until: argv.until },
  });

  log.info(
    `📊 Found ${contacts.length} local contacts and ${nlContacts.length} newsletter contacts`
  );

  const contactsToUpload: Contact[] = [],
    mismatchesToFix: Mismatch[] = [];
  const testIds = argv.fix.filter(isMismatchTestId);

  for (const contact of contacts) {
    const i = nlContacts.findIndex((nc) => nc.email === contact.email);

    // Remove found contact so we can later see which contacts are in the
    // newsletter service but not in our database
    const nlContact = i !== -1 ? nlContacts.splice(i, 1)[0] : undefined;

    if (nlContact) {
      const matchedTestIds = testIds.filter((id) =>
        mismatchTests[id].test(contact, nlContact)
      );
      if (matchedTestIds.length > 0) {
        mismatchesToFix.push([contact, nlContact, matchedTestIds]);
      }
    } else if (
      argv.fix.includes('new-contacts') &&
      // Only consider active statuses for upload
      (contact.newsletter.status === NewsletterStatus.Subscribed ||
        contact.newsletter.status === NewsletterStatus.Pending)
    ) {
      contactsToUpload.push(contact);
    }
  }

  return {
    contactsToUpload,
    mismatchesToFix,
    nlContactsToImport: nlContacts,
  };
}

/**
 * Prints a report detailing exactly what changes will be made during the
 * reconciliation process.
 *
 * @param data The reconciliation data
 * @param argv The command line arguments
 */
function printReport(
  data: ReconciliationData,
  argv: SyncNewsletterReconcileArgs
) {
  log.info('');
  log.info('============ Reconciliation Report ============');

  if (argv.fix.includes('missing-contacts')) {
    log.info('📥 Contacts missing from our database:');
    if (data.nlContactsToImport.length === 0) {
      log.info('  • (none)');
    }
    for (const nc of data.nlContactsToImport) {
      log.info(
        `  • ${nc.email}: status=${nc.status}, groups=[${groupsList(nc.groups)}]`
      );
    }
  }

  log.info('⚠️ Mismatched contacts:');
  if (data.mismatchesToFix.length === 0) {
    log.info('  • (none)');
  }
  for (const [c, nc, ids] of data.mismatchesToFix) {
    log.info(
      `  • ${c.email}: ${ids.map((id) => mismatchTests[id].print(c, nc)).join(', ')}`
    );
  }

  if (argv.fix.includes('new-contacts')) {
    log.info('📤 New contacts to upload to newsletter service:');
    if (data.contactsToUpload.length === 0) {
      log.info('  • (none)');
    }
    for (const c of data.contactsToUpload) {
      log.info(
        `  • ${c.email}: status=${c.newsletter.status}, groups=[${groupsList(c.newsletter.groups)}]`
      );
    }
  }

  log.info('');
}

/**
 * Import contacts from the newsletter service into our database.
 *
 * @param nlContacts The newsletter contacts to import
 * @param danger Make the changes; otherwise only report what would be done
 */
async function importNlContacts(
  nlContacts: NewsletterContact[],
  danger: boolean
) {
  log.info(
    `📥 Importing ${nlContacts.length} contacts from newsletter service...`
  );

  // TODO: this filter could be removed once we delete expired pending contacts
  const validNlContacts = nlContacts.filter(
    (nc) => nc.status !== NewsletterStatus.Pending
  );

  log.info(
    `  ℹ️ Skipping ${nlContacts.length - validNlContacts.length} contacts with pending status`
  );

  if (danger) {
    for (const nlContact of validNlContacts) {
      await contactsService.createContact(
        {
          email: nlContact.email,
          firstname: nlContact.firstname,
          lastname: nlContact.lastname,
          joined: nlContact.joined,
        },
        {},
        {
          status: nlContact.status,
          groups: nlContact.groups,
        },
        null,
        { sync: false }
      );
    }
  }
}

/**
 * Upload new contacts to the newsletter service.
 *
 * @param contacts The contacts to upload
 * @param danger Make the changes; otherwise only report what would be done
 * @returns The number of contacts that failed
 */
async function uploadNew(contacts: Contact[], danger: boolean) {
  log.info(
    `📤 Uploading ${contacts.length} new contacts to newsletter service...`
  );
  return danger ? await newsletterBulkService.upsertContacts(contacts) : 0;
}

/**
 * Run the fixes for all of the given mismatches found.
 *
 * @param mismatches The list of mismatches
 * @param testIds The list of test IDs to fix
 * @param danger Make the changes; otherwise only report what would be done
 * @returns The number of contacts that failed
 */
async function runMismatchFixes(
  mismatches: Mismatch[],
  testIds: SyncNewsletterMismatchTestId[],
  danger: boolean
) {
  let failed = 0;
  for (const testId of testIds) {
    const mismatchesForTest = mismatches.filter(([, , m]) =>
      m.includes(testId)
    );
    log.info(
      `️🛠️ Fixing ${mismatchesForTest.length} mismatched contacts for test "${testId}"...`
    );
    if (mismatchesForTest.length > 0 && danger) {
      failed += await mismatchTests[testId].reconcile(mismatchesForTest);
    }
  }
  return failed;
}

/**
 * Reconcile newsletter contacts between our database and the newsletter
 * service. This tool can be used to ensure both sides have consistent data.
 *
 * @param argv The command line arguments
 */
export async function reconcile(
  argv: SyncNewsletterReconcileArgs
): Promise<void> {
  if (!newsletterBulkService.isEnabled) {
    log.info('No bulk newsletter provider is configured, nothing to sync');
    return;
  }
  // beabee is the source of the profile's newsletter state, so only uploading
  // what's missing applies; without it the command stops before any API call
  if (config.newsletter.provider === 'salesforce') {
    const skipped = argv.fix.filter((id) => id !== 'new-contacts');
    if (skipped.length) {
      log.info(
        `Salesforce only takes the new-contacts fix, skipping: ${skipped.join(', ')}`
      );
    }
    if (!argv.fix.includes('new-contacts')) return;
    argv = { ...argv, fix: ['new-contacts'] };
  }

  await runApp(async () => {
    // Prevent uploading new contacts when we are only fetching limited data
    // from the newsletter service
    if ((argv.since || argv.until) && argv.fix.includes('new-contacts')) {
      log.error('Cannot use --since or --until with --fix new-contacts');
      return;
    }

    const data = await fetchContacts(argv);

    if (argv.report) {
      printReport(data, argv);
    }

    if (!argv.danger) {
      log.info('🔍 DRY RUN - No changes will actually be made');
    }

    if (argv.fix.includes('missing-contacts')) {
      await importNlContacts(data.nlContactsToImport, argv.danger);
    }
    let failed = await runMismatchFixes(
      data.mismatchesToFix,
      argv.fix.filter(isMismatchTestId),
      argv.danger
    );
    if (argv.fix.includes('new-contacts')) {
      failed += await uploadNew(data.contactsToUpload, argv.danger);
    }

    if (failed > 0) {
      log.error(`❌ Newsletter reconciliation failed for ${failed} contacts`);
      process.exitCode = 1;
    } else {
      log.info('✅ Newsletter reconciliation completed successfully!');
    }
  });
}
