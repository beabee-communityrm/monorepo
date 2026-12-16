import type {
  CreatePaymentData,
  CreatePaymentV2Data,
  GetPaymentData,
  GetPaymentsQuery,
  Paginated,
  PaymentFlowResult,
  Serial,
} from '@beabee/beabee-common';

import type { BaseClientOptions } from '../types/index.js';
import { cleanUrl } from '../utils/index.js';
import { BaseClient } from './base.client.js';

/**
 * Client for managing contact payment operations
 * Handles payment methods, payment flows, and payment history for contacts
 */
export class ContactPaymentClient extends BaseClient {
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
   * Start a one-time payment
   * @param id - The contact ID, or `me` for the current user
   */
  async create(
    id: string,
    dataIn: CreatePaymentData
  ): Promise<PaymentFlowResult>;
  /**
   * Take a one-time payment that a `payment` object pays for
   * @param id - The contact ID, or `me` for the current user
   * @returns Nothing once the payment is taken, or where the provider sends
   * the contact first
   */
  async create(
    id: string,
    dataIn: CreatePaymentV2Data
  ): Promise<PaymentFlowResult | undefined>;
  async create(
    id: string,
    dataIn: CreatePaymentData | CreatePaymentV2Data
  ): Promise<PaymentFlowResult | undefined> {
    const { data } = await this.fetch.post<Serial<PaymentFlowResult> | null>(
      `/${id}/payment`,
      'payment' in dataIn
        ? dataIn
        : {
            amount: dataIn.amount,
            payFee: dataIn.payFee,
            paymentMethod: dataIn.paymentMethod,
            completeUrl: dataIn.completeUrl,
          }
    );
    return data ?? undefined;
  }

  /**
   * Complete a one-time payment
   * @param id - The contact ID, or `me` for the current user
   */
  async complete(id: string, paymentFlowId: string): Promise<void> {
    await this.fetch.post(`/${id}/payment/complete`, {
      paymentFlowId,
    });
  }

  /**
   * Lists payment history for a contact
   * Includes payment status, amounts, and dates
   * @param id - The contact ID
   * @param query - Query parameters for filtering payments
   * @returns Paginated list of payment data
   */
  async list(
    id: string,
    query: GetPaymentsQuery = {}
  ): Promise<Paginated<GetPaymentData>> {
    const { data } = await this.fetch.get<Serial<Paginated<GetPaymentData>>>(
      `/${id}/payment`,
      query
    );
    return {
      ...data,
      items: data.items.map((item) => ({
        ...item,
        chargeDate: ContactPaymentClient.deserializeDate(item.chargeDate),
      })),
    };
  }
}
