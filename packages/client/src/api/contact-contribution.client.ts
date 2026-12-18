import {
  type CompletePaymentFlowV2Data,
  type ContactContributionData,
  ContributionPeriod,
  type PaymentFlowResult,
  type Serial,
  type SetContributionData,
  type StartContributionData,
  type StartContributionV2Data,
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
   * Deserialize the answer to a payment flow request
   * @param data - Where to send the contact, or their contribution
   * @returns The same, with the contribution's dates as dates
   */
  static deserializeFlowResult(
    data: Serial<PaymentFlowResult | ContactContributionData>
  ): PaymentFlowResult | ContactContributionData {
    return 'type' in data ? this.deserialize(data) : data;
  }

  /**
   * Start a new contribution
   * @param id - The contact ID, or `me` for the current user
   * @param startData - The contribution. With a `payment` object it names how
   * it is paid, and the answer is the contribution unless the provider sends
   * the contact away first
   */
  async start(
    id: string,
    startData: StartContributionData
  ): Promise<PaymentFlowResult>;
  async start(
    id: string,
    startData: StartContributionV2Data
  ): Promise<PaymentFlowResult | ContactContributionData>;
  async start(
    id: string,
    startData: StartContributionData | StartContributionV2Data
  ): Promise<PaymentFlowResult | ContactContributionData> {
    const { data } = await this.fetch.post<
      Serial<PaymentFlowResult | ContactContributionData>
    >(`/${id}/contribution`, startData);
    return ContactContributionClient.deserializeFlowResult(data);
  }

  /**
   * Complete starting a contribution
   * @param id - The contact ID, or `me` for the current user
   * @param paymentFlow - The ID of the payment flow, or the `payment` object
   * of one that was started with a `payment` object
   */
  async completeStart(
    id: string,
    paymentFlow: string | CompletePaymentFlowV2Data
  ): Promise<ContactContributionData> {
    const { data } = await this.fetch.post<Serial<ContactContributionData>>(
      `/${id}/contribution/complete`,
      typeof paymentFlow === 'string'
        ? { paymentFlowId: paymentFlow }
        : paymentFlow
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
