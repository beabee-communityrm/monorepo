import {
  BaseNewsletterGroupData,
  NewsletterStatus,
} from '@beabee/beabee-common';

import axios from 'axios';
import crypto from 'crypto';

import { MailchimpNewsletterConfig } from '#config/config';
import { log as mainLogger } from '#logging';
import OptionsService from '#services/OptionsService';
import {
  MCBatch,
  MCMember,
  MCOperation,
  MCOperationResponse,
  MCStatus,
  NewsletterContact,
  NewsletterGroupChange,
  UpdateNewsletterContact,
} from '#type/index';
import { normalizeEmailAddress } from '#utils/email';
import { extractJsonArchive } from '#utils/file';
import { maskEmail, maskEmails, truncateForLog } from '#utils/log';

const log = mainLogger.child({ app: 'mailchimp' });

const BATCH_POLL_INTERVAL_MS = 5000;
const BATCH_STALL_TIMEOUT_MS = 5 * 60 * 1000;

/**
 * Create a Mailchimp API instance
 *
 * @param settings The Mailchimp API settings
 * @returns A Mailchimp API instance
 */
export function createInstance(
  settings: MailchimpNewsletterConfig['settings']
) {
  const instance = axios.create({
    baseURL: `https://${settings.datacenter}.api.mailchimp.com/3.0/`,
    auth: {
      username: 'user',
      password: settings.apiKey,
    },
  });

  instance.interceptors.request.use((config) => {
    log.info(`${config.method} ${config.url}`, {
      params: config.params,
      // Don't print all the batch operations
      ...((config.url !== '/batches/' || config.method !== 'post') && {
        data: config.data,
      }),
    });

    return config;
  });

  instance.interceptors.response.use(
    (response) => {
      return response;
    },
    (error) => {
      log.error(
        'MailChimp API returned with status ' + error.response?.status,
        {
          status: error.response?.status,
          data: maskEmails(truncateForLog(error.response?.data) ?? ''),
        }
      );
      return Promise.reject(error);
    }
  );

  /**
   * Create a batch with the given operations
   *
   * @param operations The operations to include in the batch
   * @returns
   */
  async function createBatch(operations: MCOperation[]): Promise<MCBatch> {
    log.info(`Creating batch with ${operations.length} operations`);
    const response = await instance.post('/batches/', { operations });
    return response.data as MCBatch;
  }

  /**
   * Wait for the given batch to finish processing. Polls the batch status every
   * 5 seconds until it is finished, then returns the finished batch. Gives up
   * if the batch stops making progress, so the wait scales with the number of
   * operations rather than being unbounded.
   *
   * @param batch The batch
   * @returns The finished batch
   * @throws If the batch makes no progress for BATCH_STALL_TIMEOUT_MS
   */
  async function waitForBatch(batch: MCBatch): Promise<MCBatch> {
    log.info(`Waiting for batch ${batch.id}`, {
      totalOperations: batch.total_operations,
    });

    let lastFinishedOperations = batch.finished_operations;
    let lastProgressAt = Date.now();

    while (batch.status !== 'finished') {
      if (Date.now() - lastProgressAt > BATCH_STALL_TIMEOUT_MS) {
        // Mailchimp can take hours to finalise a batch's response archive after
        // the operations themselves have completed. Callers treat a missing
        // contact as "not on the list", so returning a partial batch here would
        // clear live data; abandon the run and let the next one redo the work.
        throw new Error(
          `Batch ${batch.id} made no progress for ${BATCH_STALL_TIMEOUT_MS}ms, ` +
            `stopped at ${batch.finished_operations}/${batch.total_operations} operations`
        );
      }

      await new Promise((resolve) =>
        setTimeout(resolve, BATCH_POLL_INTERVAL_MS)
      );
      batch = (await instance.get('/batches/' + batch.id)).data;

      if (batch.finished_operations !== lastFinishedOperations) {
        lastFinishedOperations = batch.finished_operations;
        lastProgressAt = Date.now();

        log.info(`Batch ${batch.id} progress`, {
          finishedOperations: batch.finished_operations,
          totalOperations: batch.total_operations,
          erroredOperations: batch.errored_operations,
        });
      }
    }

    return batch;
  }

  /**
   * Processes the batch response. Mailchimp provides a URL to download a tar
   * archive with the responses for each operation in the batch. Check each
   * response for errors, optionally specifying which statuses are expected, and
   * return the parsed response bodies. Without validateStatus, non 2xx
   * responses are logged as errors.
   *
   * @param batch The finished batch
   * @param validateStatus Optional function to validate the status code of each operation
   * @returns Array of operation responses
   */
  async function getBatchResponses<T = unknown>(
    batch: MCBatch,
    validateStatus?: (status: number) => boolean
  ): Promise<T[]> {
    log.info(`Getting responses for batch ${batch.id}`, {
      finishedOperations: batch.finished_operations,
      totalOperations: batch.total_operations,
      erroredOperations: batch.errored_operations,
    });

    const archive = await axios({
      method: 'GET',
      url: batch.response_body_url,
      responseType: 'stream',
    });

    const responses = await extractJsonArchive<T[]>(archive.data, (json) => {
      if (!isOperationResponseArray(json)) {
        throw new Error(
          'Unexpected batch response format for batch ' + batch.id
        );
      }

      return json
        .filter((resp) => {
          if (validateStatus && !validateStatus(resp.status_code)) {
            throw new Error(
              `Unexpected error for batch ${batch.id}/${maskEmails(resp.operation_id)}, got ${resp.status_code}`
            );
          }

          const isSuccess = resp.status_code >= 200 && resp.status_code < 300;
          if (!isSuccess && !validateStatus) {
            logFailedOperation(
              resp.operation_id,
              resp.status_code,
              resp.response
            );
          }
          return isSuccess;
        })
        .map((resp) => JSON.parse(resp.response) as T);
    });

    return responses.flat();
  }

  /**
   * Dispatches a single operation to the Mailchimp API, optionally specifying
   * which statuses are expected. This can be used to specify that some error
   * codes are expected although only 2xx codes will return a body.
   *
   * For example, when fetching a member that might not exist, a 404 shouldn't
   * throw an exception. Without validateStatus, non 2xx statuses are logged as
   * errors.
   *
   * @param operation The operation
   * @param validateStatus Optional function to validate the status code
   * @returns The parsed response body or null if the status is non 2xx
   */
  async function dispatchOperation<T = unknown>(
    operation: MCOperation,
    validateStatus?: (status: number) => boolean
  ): Promise<T | null> {
    const resp = await instance({
      method: operation.method,
      ...(operation.params && { params: operation.params }),
      url: operation.path,
      ...(operation.body && { data: JSON.parse(operation.body) }),
      validateStatus: validateStatus || null,
    });
    const isSuccess = resp.status >= 200 && resp.status < 300;
    if (!isSuccess && !validateStatus) {
      logFailedOperation(operation.operation_id, resp.status, resp.data);
    }
    return isSuccess ? (resp.data as T) : null;
  }

  /**
   * Dispatches multiple operations to the Mailchimp API, either as individual
   * requests or as a batch if there are more than 20 operations.
   *
   * @param operations The operations
   * @param validateStatus Optional function to validate the status code
   * @returns The number of operations that failed
   */
  async function dispatchOperations(
    operations: MCOperation[],
    validateStatus?: (status: number) => boolean
  ): Promise<number> {
    log.info(`Dispatching ${operations.length} operations`);

    if (operations.length > 20) {
      const batch = await createBatch(operations);
      const finishedBatch = await waitForBatch(batch);
      const responses = await getBatchResponses(finishedBatch, validateStatus);
      // Only 2xx responses are returned, and with validateStatus any status it
      // rejects throws instead
      return validateStatus ? 0 : operations.length - responses.length;
    } else {
      let failed = 0;
      for (const operation of operations) {
        try {
          const result = await dispatchOperation(operation, validateStatus);
          if (result === null && !validateStatus) {
            failed++;
          }
        } catch (err) {
          failed++;
          log.error(
            `Error in operation ${maskEmails(operation.operation_id)}`,
            {
              error: err,
              operation: {
                ...operation,
                operation_id: maskEmails(operation.operation_id),
                body: operation.body && JSON.parse(operation.body),
              },
            }
          );
        }
      }
      return failed;
    }
  }

  return {
    instance,
    createBatch,
    waitForBatch,
    getBatchResponses,
    dispatchOperation,
    dispatchOperations,
  };
}

/**
 * Convert a Mailchimp status to a NewsletterStatus
 *
 * @param mcStatus The Mailchimp status
 * @returns The NewsletterStatus
 */
export function mcStatusToStatus(mcStatus: MCStatus): NewsletterStatus {
  switch (mcStatus) {
    case 'cleaned':
      return NewsletterStatus.Cleaned;
    case 'pending':
      return NewsletterStatus.Pending;
    case 'subscribed':
      return NewsletterStatus.Subscribed;
    case 'unsubscribed':
      return NewsletterStatus.Unsubscribed;
    case 'archived':
      return NewsletterStatus.None;
    default:
      log.error(`Unknown Mailchimp status: ${mcStatus}`);
      return NewsletterStatus.None;
  }
}

/**
 * Get the Mailchimp member URL for the given list ID and email address
 *
 * @param listId The Mailchimp list/audience ID
 * @param email The email address
 * @returns The Mailchimp member URL
 */
export function getMCMemberUrl(listId: string, email: string) {
  const emailHash = crypto
    .createHash('md5')
    .update(normalizeEmailAddress(email))
    .digest('hex');
  return `lists/${listId}/members/${emailHash}`;
}

/**
 * Build the Mailchimp `interests` payload for a groups update.
 *
 * - 'add'/'remove': only the listed group IDs are included, set to
 *   true/false respectively — every other group is left untouched on
 *   Mailchimp's side, regardless of what we locally think its state is.
 * - 'replace' (default): every known group is included, set to true only if
 *   it's in `groups` — a full declaration of membership.
 *
 * @param groups The group IDs the update concerns
 * @param change How `groups` should be applied
 * @returns The Mailchimp `interests` object
 */
function buildInterests(
  groups: string[],
  change: NewsletterGroupChange = 'replace'
): Record<string, boolean> {
  if (change === 'add' || change === 'remove') {
    return Object.fromEntries(groups.map((id) => [id, change === 'add']));
  }

  const allGroupIds = OptionsService.getJSON('newsletter-groups').map(
    (group: BaseNewsletterGroupData) => group.id
  );
  return Object.fromEntries(
    allGroupIds.map((id: string) => [id, groups.includes(id)])
  );
}

/**
 * Convert a NewsletterContact to a Mailchimp member object
 *
 * @param nlContact The newsletter contact
 * @returns The Mailchimp member object
 */
export function nlContactToMCMember(
  nlContact: UpdateNewsletterContact
): Partial<MCMember> {
  if (nlContact.status === NewsletterStatus.None) {
    throw new Error(
      'NewsletterStatus = None for ' + maskEmail(nlContact.email)
    );
  }

  return {
    email_address: nlContact.email,
    status: nlContact.status,
    ...((nlContact.firstname || nlContact.lastname || nlContact.fields) && {
      merge_fields: {
        ...(nlContact.firstname && { FNAME: nlContact.firstname }),
        ...(nlContact.lastname && { LNAME: nlContact.lastname }),
        ...nlContact.fields,
      },
    }),
    ...(nlContact.groups && {
      interests: buildInterests(
        nlContact.groups,
        nlContact.newsletterGroupChange
      ),
    }),
  };
}

/**
 * Convert a Mailchimp member object to a NewsletterContact
 *
 * @param member The Mailchimp member
 * @returns The newsletter contact
 */
export function mcMemberToNlContact(member: MCMember): NewsletterContact {
  const { FNAME, LNAME, ...fields } = member.merge_fields;
  const activeMemberTag = OptionsService.getText(
    'newsletter-active-member-tag'
  );
  const activeUserTag = OptionsService.getText('newsletter-active-user-tag');

  return {
    email: normalizeEmailAddress(member.email_address),
    firstname: FNAME || '',
    lastname: LNAME || '',
    joined: new Date(
      member.timestamp_opt || member.timestamp_signup || member.last_changed
    ),
    status: mcStatusToStatus(member.status),
    groups: member.interests
      ? Object.entries(member.interests)
          .filter(([group, isOptedIn]) => isOptedIn)
          .map(([group]) => group)
      : [],
    tags: member.tags.map((tag) => tag.name),
    fields,
    isActiveMember:
      member.tags.findIndex((t) => t.name === activeMemberTag) !== -1,
    isActiveUser: member.tags.findIndex((t) => t.name === activeUserTag) !== -1,
  };
}

/**
 * Log an operation that failed, with email addresses masked in its ID and
 * response body
 *
 * @param operationId The operation ID
 * @param status The status code
 * @param body The response body
 */
function logFailedOperation(
  operationId: string,
  status: number,
  body: unknown
): void {
  log.error(
    `Operation ${maskEmails(operationId)} failed with status ${status}`,
    { response: maskEmails(truncateForLog(body) ?? '') }
  );
}

/**
 * Checks if the given object is an array of Mailchimp operation responses
 *
 * @param obj The object to check
 */
function isOperationResponseArray(obj: unknown): obj is MCOperationResponse[] {
  return (
    Array.isArray(obj) &&
    obj.every(
      (item) =>
        typeof item === 'object' &&
        item !== null &&
        'status_code' in item &&
        'response' in item &&
        'operation_id' in item
    )
  );
}
