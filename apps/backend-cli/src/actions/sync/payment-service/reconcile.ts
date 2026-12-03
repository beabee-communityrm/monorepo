import { ActivityEventType, PaymentStatus } from '@beabee/beabee-common';
import { getRepository, runTransaction } from '@beabee/core/database';
import { log as mainLogger } from '@beabee/core/logging';
import {
  ContactContribution,
  ContactPaymentAccount,
  Payment,
} from '@beabee/core/models';
import { runApp } from '@beabee/core/server';
import {
  activityService,
  contactRoleService,
  paymentBulkService,
} from '@beabee/core/services';
import type {
  ContributionCustomerState,
  ContributionMandateState,
  ContributionState,
  ContributionSubscriptionState,
  PaymentRecord,
} from '@beabee/core/type';
import { getAccountSubscriptionId } from '@beabee/core/utils/payment';

import { In, IsNull, Not } from 'typeorm';

import type {
  PaymentReconciliation,
  SyncPaymentServiceReconcileArgs,
} from '../../../types/sync.js';
import {
  classifyPaymentRecords,
  countStatusChanges,
  printPaymentMismatch,
} from '../../../utils/payment-reconcile.js';

const log = mainLogger.child({ app: 'sync-payment-service-reconcile' });

/**
 * Sync our subscription data with the payment provider's subscription state
 *
 * @param subscriptionId The subscription ID
 * @param state The subscription's state at the payment provider
 * @returns Any updates to be applied to the contribution, and whether the
 * contact should lose their membership
 */
function syncSubscription(
  subscriptionId: string,
  state: ContributionSubscriptionState
):
  | {
      updates: { subscriptionId: null; cancelledAt?: Date };
      revokeMember: boolean;
    }
  | undefined {
  switch (state.status) {
    case 'cancelled':
      log.info(`    🚫 Cancelling subscription ${subscriptionId}`);
      return {
        updates: { cancelledAt: state.cancelledAt, subscriptionId: null },
        revokeMember: false,
      };
    case 'expired':
      log.info(`    🗑️ Removing incomplete subscription ${subscriptionId}`);
      return { updates: { subscriptionId: null }, revokeMember: true };
    case 'missing':
      log.info(`    🗑️ Removing missing subscription ${subscriptionId}`);
      return { updates: { subscriptionId: null }, revokeMember: false };
  }
}

/**
 * Sync our mandate data with the payment provider's mandate state
 *
 * @param mandateId The mandate ID
 * @param state The mandate's state at the payment provider
 * @returns Any updates to be applied to the account
 */
function syncPaymentMethod(
  mandateId: string,
  state: ContributionMandateState
): { mandateId: null } | undefined {
  switch (state) {
    case 'detached':
      log.info(`    🔌 Detaching mandate ${mandateId}`);
      return { mandateId: null };
    case 'missing':
      log.info(`    🗑️ Removing missing mandate ${mandateId}`);
      return { mandateId: null };
  }
}

/**
 * Sync our customer data with the payment provider's customer state
 *
 * @param customerId The customer ID
 * @param state The customer's state at the payment provider
 * @returns Whether the account is gone, along with its subscription
 */
function syncCustomer(
  customerId: string,
  state: ContributionCustomerState
): boolean {
  switch (state) {
    case 'deleted':
      log.info(`    🗑️ Removing deleted customer ${customerId}`);
      return true;
    case 'missing':
      log.info(`    🗑️ Removing missing customer ${customerId}`);
      return true;
    default:
      return false;
  }
}

/**
 * Compare our payments with the payment provider's. Checks the payments
 * created in the reconciliation window, plus all payments we hold as
 * unfinished, as those can change long after they were created.
 *
 * Our payments are read before the provider's, so the provider's payment is
 * never older than ours. Read the other way round, a payment that a webhook
 * updated in between would be set back to the provider's earlier state.
 *
 * @param accounts The accounts to reconcile payments for
 * @param argv The command line arguments
 * @returns The payment reconciliation data
 */
async function fetchPayments(
  accounts: ContactPaymentAccount[],
  argv: SyncPaymentServiceReconcileArgs
): Promise<PaymentReconciliation> {
  const contactIdByCustomerId = new Map<string, string>();
  for (const account of accounts) {
    if (account.customerId) {
      contactIdByCustomerId.set(account.customerId, account.contactId);
    }
  }

  log.info('📡 Loading payments...');
  const payments = new Map(
    (
      await getRepository(Payment).find({
        where: { ...(argv.contactIds && { contactId: In(argv.contactIds) }) },
        select: {
          id: true,
          status: true,
          amount: true,
          chargeDate: true,
          description: true,
          subscriptionId: true,
          type: true,
        },
      })
    )
      .filter((payment) => paymentBulkService.isPaymentId(payment.id))
      .map((payment) => [payment.id, payment])
  );
  log.info(`📊 Found ${payments.size} payments with the payment provider`);

  let oldest = new Date();
  for (const payment of payments.values()) {
    if (payment.chargeDate < oldest) {
      oldest = payment.chargeDate;
    }
  }

  const records = await paymentBulkService.fetchPayments({
    ...(argv.contactIds && { customerIds: [...contactIdByCustomerId.keys()] }),
    since: argv.since,
    until: argv.until,
    oldest,
  });
  const data: PaymentReconciliation = {
    ...classifyPaymentRecords(records, payments, contactIdByCustomerId),
    orphans: [],
  };

  const checkedIds = new Set(records.map((record) => record.id));
  const unfinished = [...payments.values()].filter(
    (payment) =>
      !checkedIds.has(payment.id) &&
      (payment.status === PaymentStatus.Draft ||
        payment.status === PaymentStatus.Pending)
  );
  const unfinishedRecords = await paymentBulkService.fetchPaymentsByIds(
    unfinished.map((payment) => payment.id)
  );
  const { mismatches } = classifyPaymentRecords(
    [...unfinishedRecords.values()].filter(
      (record): record is PaymentRecord => record !== null
    ),
    payments,
    contactIdByCustomerId
  );
  data.mismatches.push(...mismatches);
  data.orphans = unfinished.filter(
    (payment) => unfinishedRecords.get(payment.id) === null
  );

  log.info(
    `📊 Found ${data.mismatches.length} mismatched, ${data.missing.length} missing and ${data.orphans.length} orphaned payments`
  );
  for (const [change, count] of countStatusChanges(data.mismatches)) {
    log.info(`  • ${change}: ${count}`);
  }

  return data;
}

/**
 * Prints a report detailing exactly what changes will be made to payments
 * during the reconciliation process.
 *
 * @param data The payment reconciliation data
 */
function printPaymentReport(data: PaymentReconciliation) {
  log.info('');
  log.info('============ Payment Reconciliation Report ============');

  log.info('⚠️ Mismatched payments:');
  if (data.mismatches.length === 0) {
    log.info('  • (none)');
  }
  for (const mismatch of data.mismatches) {
    log.info(`  • ${mismatch.payment.id}: ${printPaymentMismatch(mismatch)}`);
  }

  log.info('📥 Payments missing from our database:');
  if (data.missing.length === 0) {
    log.info('  • (none)');
  }
  for (const { id, contactId, data: payment } of data.missing) {
    log.info(
      `  • ${id}: contact=${contactId}, status=${payment.status}, amount=${payment.amount}, chargeDate=${payment.chargeDate.toISOString()}`
    );
  }

  log.info('🗑️ Payments the payment provider no longer has (not changed):');
  if (data.orphans.length === 0) {
    log.info('  • (none)');
  }
  for (const payment of data.orphans) {
    log.info(`  • ${payment.id}: status=${payment.status}`);
  }

  log.info('');
}

/**
 * Write the reconciled payment data to our database. Only the payment rows
 * are written: no emails, activity events or membership changes follow from
 * a fixed payment.
 *
 * @param data The payment reconciliation data
 * @param argv The command line arguments
 * @returns The number of payments that could not be written
 */
async function fixPayments(
  data: PaymentReconciliation,
  argv: SyncPaymentServiceReconcileArgs
): Promise<number> {
  let failed = 0;

  if (argv.fix.includes('payments')) {
    log.info(`🛠️ Fixing ${data.mismatches.length} mismatched payments...`);
    if (argv.danger) {
      for (const { payment, data: updates } of data.mismatches) {
        try {
          // Only write over the status that was compared: a webhook can
          // have updated the payment since, and its data is newer than ours
          const result = await getRepository(Payment).update(
            { id: payment.id, status: payment.status },
            updates
          );
          if (!result.affected) {
            log.info(`  ⏭️ Skipped ${payment.id}, it changed in the meantime`);
          }
        } catch (e) {
          failed++;
          log.error(`  ❌ Failed to fix payment ${payment.id}`, e);
        }
      }
    }
  }

  if (argv.fix.includes('missing-payments')) {
    log.info(`📥 Creating ${data.missing.length} missing payments...`);
    if (argv.danger) {
      for (const { id, contactId, data: payment } of data.missing) {
        try {
          // Ignore the payment if a webhook has created it since
          await getRepository(Payment)
            .createQueryBuilder()
            .insert()
            .values({ id, contactId, ...payment })
            .orIgnore()
            .execute();
        } catch (e) {
          failed++;
          log.error(`  ❌ Failed to create payment ${id}`, e);
        }
      }
    }
  }

  return failed;
}

/**
 * Process a single account, syncing its subscription, mandate and customer
 * with their states at the payment provider.
 *
 * @param account The account to process, with its contact
 * @param argv The command line arguments
 * @param state The states of the account's objects at the payment provider
 */
async function processAccount(
  account: ContactPaymentAccount,
  argv: SyncPaymentServiceReconcileArgs,
  state: ContributionState
) {
  const contact = account.contact;
  const subscriptionId = getAccountSubscriptionId(account);
  log.info(`👤 Syncing ${contact.email}`);

  const updates: Partial<
    Pick<ContactContribution, 'subscriptionId' | 'cancelledAt'>
  > = {};
  const accountUpdates: Partial<Pick<ContactPaymentAccount, 'mandateId'>> = {};
  let removeAccount = false;
  let revokeMember = false;

  if (subscriptionId && state.subscription) {
    log.info(`  📋 Syncing subscription ${subscriptionId}`);
    const result = syncSubscription(subscriptionId, state.subscription);
    Object.assign(updates, result?.updates);
    revokeMember = !!result?.revokeMember;
  }

  if (account.mandateId && state.mandate) {
    log.info(`  💳 Syncing mandate ${account.mandateId}`);
    Object.assign(
      accountUpdates,
      syncPaymentMethod(account.mandateId, state.mandate)
    );
  }

  if (account.customerId && state.customer) {
    log.info(`  👤 Syncing customer ${account.customerId}`);
    removeAccount = syncCustomer(account.customerId, state.customer);
    if (removeAccount && subscriptionId) {
      updates.subscriptionId = null;
    }
  }

  const hasUpdates = Object.keys(updates).length > 0;
  const hasAccountUpdates = Object.keys(accountUpdates).length > 0;

  // Apply updates
  if (hasUpdates || hasAccountUpdates || removeAccount) {
    log.info(
      `  🔄 Updating account`,
      { ...account, contact: undefined, subscriptionId },
      { ...updates, ...accountUpdates, removeAccount }
    );

    if (argv.danger) {
      // The account and the contribution can change while the provider's
      // objects are fetched, so only write if they still have the ids that
      // were checked
      const accountGuard = {
        contactId: contact.id,
        provider: account.provider,
        mandateId: account.mandateId ?? IsNull(),
        customerId: account.customerId ?? IsNull(),
      };
      const written = await runTransaction(async (em) => {
        if (
          !(await em.getRepository(ContactPaymentAccount).countBy(accountGuard))
        ) {
          return false;
        }
        if (hasUpdates && subscriptionId) {
          const result = await em
            .getRepository(ContactContribution)
            .update({ contactId: contact.id, subscriptionId }, updates);
          if (!result.affected) {
            return false;
          }
        }
        if (removeAccount) {
          await em.getRepository(ContactPaymentAccount).delete(accountGuard);
        } else if (hasAccountUpdates) {
          await em
            .getRepository(ContactPaymentAccount)
            .update(accountGuard, accountUpdates);
        }
        return true;
      });
      if (!written) {
        log.info('  ⏭️ Skipped, the account changed in the meantime');
        return;
      }

      if (revokeMember) {
        await contactRoleService.revokeContactRole(contact, 'member');
      }
      if (updates.cancelledAt) {
        await activityService.addEvent({
          eventType: ActivityEventType.ContactContributionCancelled,
          targetId: contact.id,
          metadata: { subscriptionId },
        });
      }
    }
  }
}

/**
 * Reconcile our contribution and payment data with the payment provider. This
 * tool can be used to bring our side back in line after webhooks were missed
 * or handled incorrectly.
 *
 * @param argv The command line arguments
 */
export const reconcile = async (
  argv: SyncPaymentServiceReconcileArgs
): Promise<void> => {
  if (!paymentBulkService.isEnabled) {
    log.error('❌ No payment provider is configured');
    process.exitCode = 1;
    return;
  }

  await runApp(async () => {
    log.info('📡 Loading accounts...');
    const accounts = (
      await getRepository(ContactPaymentAccount).find({
        where: {
          customerId: Not(IsNull()),
          ...(argv.contactIds && { contactId: In(argv.contactIds) }),
        },
        relations: { contact: { contribution: true } },
      })
    ).filter(
      (account) =>
        !!account.customerId &&
        paymentBulkService.isCustomerId(account.customerId)
    );

    log.info(`📊 Found ${accounts.length} accounts with the payment provider`);

    if (!argv.danger) {
      log.info('🔍 DRY RUN - No changes will actually be made');
    }

    let failed = 0;
    if (
      argv.fix.includes('subscriptions') ||
      argv.fix.includes('mandates') ||
      argv.fix.includes('customers')
    ) {
      const { states, failures } =
        await paymentBulkService.fetchContributionStates(accounts, {
          partial: !!argv.contactIds,
          subscriptions: argv.fix.includes('subscriptions'),
          mandates: argv.fix.includes('mandates'),
          customers: argv.fix.includes('customers'),
        });

      for (const { contactId, error } of failures) {
        failed++;
        log.error(
          `  ❌ Failed to fetch the payment provider state of ${contactId}`,
          error
        );
      }

      for (const account of accounts) {
        const state = states.get(account.contactId);
        if (!state) {
          continue;
        }
        try {
          await processAccount(account, argv, state);
        } catch (e) {
          failed++;
          log.error(`  ❌ Failed to sync ${account.contact.email}`, e);
        }
      }
    }

    if (
      argv.fix.includes('payments') ||
      argv.fix.includes('missing-payments')
    ) {
      const data = await fetchPayments(accounts, argv);
      if (argv.report) {
        printPaymentReport(data);
      }
      failed += await fixPayments(data, argv);
    }

    if (failed > 0) {
      log.error(`❌ Reconciliation completed with ${failed} failures`);
      process.exitCode = 1;
    } else {
      log.info('✅ Reconciliation completed successfully!');
    }
  });
};
