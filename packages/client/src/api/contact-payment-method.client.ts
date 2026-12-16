import type {
  CompletePaymentFlowV2Data,
  ContactContributionData,
  PaymentFlowResult,
  UpdatePaymentMethodV2Data,
} from '@beabee/beabee-common';

import type { BaseClientOptions } from '../types/index.js';
import { cleanUrl } from '../utils/index.js';
import { BaseClient } from './base.client.js';
import { ContactContributionClient } from './contact-contribution.client.js';

/**
 * Client for managing contact payment method operations
 */
export class ContactPaymentMethodClient extends BaseClient {
  /**
   * Creates a new contact payment client
   * @param options - The client options
   */
  constructor(protected override readonly options: BaseClientOptions) {
    super({
      ...options,
      path: cleanUrl(options.path + '/contact'),
    });
  }

  /**
   * Updates a contact's payment method
   * Initiates a payment flow for setting up a new payment method
   * @param id - The contact ID, or `me` for the current user
   * @param completeUrl - Where the payment provider sends the contact back to
   * @param paymentMethod - The payment method identifier, or undefined to
   * change payment source but keep the same method (e.g. new card)
   * @returns Payment flow parameters for client-side handling
   */
  async update(
    id: string,
    completeUrl: string,
    paymentMethod?: string
  ): Promise<PaymentFlowResult>;
  /**
   * Replaces a contact's payment method with the one a `payment` object names
   * @param id - The contact ID, or `me` for the current user
   * @param updateData - The `payment` object
   * @returns The contribution, unless the provider sends the contact away
   * first
   */
  async update(
    id: string,
    updateData: UpdatePaymentMethodV2Data
  ): Promise<PaymentFlowResult | ContactContributionData>;
  async update(
    id: string,
    completeUrlOrData: string | UpdatePaymentMethodV2Data,
    paymentMethod?: string
  ): Promise<PaymentFlowResult | ContactContributionData> {
    const { data } = await this.fetch.put(
      `/${id}/payment-method`,
      typeof completeUrlOrData === 'string'
        ? { completeUrl: completeUrlOrData, paymentMethod }
        : completeUrlOrData
    );
    return ContactContributionClient.deserializeFlowResult(data);
  }

  /**
   * Completes a payment method update flow
   * Called after the payment provider redirects back to the application
   * @param id - The contact ID, or `me` for the current user
   * @param paymentFlow - The ID of the payment flow to complete, or the
   * `payment` object of one that was started with a `payment` object
   * @returns Updated contribution information
   */
  async completeUpdate(
    id: string,
    paymentFlow: string | CompletePaymentFlowV2Data
  ): Promise<ContactContributionData> {
    const { data } = await this.fetch.post(
      `/${id}/payment-method/complete`,
      typeof paymentFlow === 'string'
        ? { paymentFlowId: paymentFlow }
        : paymentFlow
    );
    return ContactContributionClient.deserialize(data);
  }
}
