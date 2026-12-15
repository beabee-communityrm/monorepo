import type {
  ContactContributionData,
  PaymentFlowResult,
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
  ): Promise<PaymentFlowResult> {
    const { data } = await this.fetch.put(`/${id}/payment-method`, {
      completeUrl,
      paymentMethod,
    });
    return data;
  }

  /**
   * Completes a payment method update flow
   * Called after the payment provider redirects back to the application
   * @param id - The contact ID, or `me` for the current user
   * @param paymentFlowId - The ID of the payment flow to complete
   * @returns Updated contribution information
   */
  async completeUpdate(
    id: string,
    paymentFlowId: string
  ): Promise<ContactContributionData> {
    const { data } = await this.fetch.post(`/${id}/payment-method/complete`, {
      paymentFlowId,
    });
    return ContactContributionClient.deserialize(data);
  }
}
