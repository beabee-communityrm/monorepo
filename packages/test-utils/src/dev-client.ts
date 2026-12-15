import type { BaseNewsletterGroupData } from '@beabee/beabee-common';
import { BaseClient, type BaseClientOptions } from '@beabee/client';

/**
 * The `/dev` endpoints of a stack in dev mode, for app state the tests can't
 * set through the API, such as what the test newsletter provider holds
 */
export class DevClient extends BaseClient {
  constructor(options: BaseClientOptions) {
    super({ ...options, path: `${options.path}/dev` });
  }

  /** Tests log in more often from one address than the limits allow */
  async clearRateLimits(): Promise<void> {
    await this.fetch.post('/clear-rate-limiter-cache');
  }

  /** Set the groups the test newsletter provider offers */
  async setNewsletterGroups(groups: BaseNewsletterGroupData[]): Promise<void> {
    await this.fetch.post('/newsletter-groups', groups);
  }

  /** Send a contact's newsletter status and groups to the test provider */
  async syncNewsletterContact(contactId: string): Promise<void> {
    await this.fetch.post(`/newsletter-contact/${contactId}`);
  }

  /** The latest signup flow of an email, otherwise only in the confirmation email */
  async getSignupFlowId(email: string): Promise<string> {
    const { data } = await this.fetch.get<{ id: string }>(
      `/signup-flow/${encodeURIComponent(email)}`
    );
    return data.id;
  }
}
