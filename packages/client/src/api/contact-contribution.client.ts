import {
  type ContactContributionData,
  ContributionPeriod,
  type PaymentFlowResult,
  type Serial,
  type SetContributionData,
  type StartContributionData,
  type StartManualContributionData,
} from '@beabee/beabee-common';

import type { BaseClientOptions } from '../types/index.js';
import { cleanUrl } from '../utils/index.js';
import { BaseClient } from './base.client.js';

/**
 * Client for managing contribution operations
 */
export class ContactContributionClient extends BaseClient {
  constructor(protected override readonly options: BaseClientOptions) {
    super({
      ...options,
      path: cleanUrl(options.path + '/contact'),
    });
  }

  /**
   * Deserialize a contribution
   */
  static deserialize(
    data: Serial<ContactContributionData>
  ): ContactContributionData {
    return {
      ...data,
      cancellationDate: this.deserializeDate(data.cancellationDate),
      membershipExpiryDate: this.deserializeDate(data.membershipExpiryDate),
      renewalDate: this.deserializeDate(data.renewalDate),
    };
  }

  /**
   * Get a contact's contribution information
   * @param id - The contact ID, or `me` for the current user
   */
  async get(id: string): Promise<ContactContributionData> {
    const { data } = await this.fetch.get<Serial<ContactContributionData>>(
      `/${id}/contribution`
    );
    return ContactContributionClient.deserialize(data);
  }

  /**
   * Update a contact's contribution
   * @param id - The contact ID, or `me` for the current user
   */
  async update(
    id: string,
    updateData: SetContributionData
  ): Promise<ContactContributionData> {
    const { data } = await this.fetch.patch<Serial<ContactContributionData>>(
      `/${id}/contribution`,
      {
        amount: updateData.amount,
        period: updateData.period,
        payFee:
          updateData.payFee && updateData.period === ContributionPeriod.Monthly,
        prorate:
          updateData.prorate &&
          updateData.period === ContributionPeriod.Annually,
      }
    );
    return ContactContributionClient.deserialize(data);
  }

  /**
   * Set or replace a contact's manual contribution
   */
  async startManual(
    id: string,
    startData: StartManualContributionData
  ): Promise<ContactContributionData> {
    const { data } = await this.fetch.post<Serial<ContactContributionData>>(
      `/${id}/contribution`,
      startData
    );
    return ContactContributionClient.deserialize(data);
  }

  /**
   * Remove a contact's contribution. One that a provider is collecting has to
   * be cancelled first
   */
  async remove(id: string): Promise<void> {
    await this.fetch.delete(`/${id}/contribution`);
  }

  /**
   * Start a new contribution
   * @param id - The contact ID, or `me` for the current user
   */
  async start(
    id: string,
    startData: StartContributionData
  ): Promise<PaymentFlowResult> {
    const { data } = await this.fetch.post<Serial<PaymentFlowResult>>(
      `/${id}/contribution`,
      startData
    );
    return data;
  }

  /**
   * Complete starting a contribution
   * @param id - The contact ID, or `me` for the current user
   */
  async completeStart(
    id: string,
    paymentFlowId: string
  ): Promise<ContactContributionData> {
    const { data } = await this.fetch.post<Serial<ContactContributionData>>(
      `/${id}/contribution/complete`,
      {
        paymentFlowId,
      }
    );
    return ContactContributionClient.deserialize(data);
  }

  /**
   * Cancel a contribution
   */
  async cancel(id: string): Promise<void> {
    await this.fetch.post(`/${id}/contribution/cancel`);
  }
}
