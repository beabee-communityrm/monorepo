import {
  type CompletePaymentFlowV2Data,
  type CompleteSignupData,
  type ConfirmSignupResult,
  ContributionPeriod,
  type PaymentFlowResult,
  type Serial,
  type SignupData,
  type SignupV2Data,
} from '@beabee/beabee-common';

import type { BaseClientOptions } from '../types/index.js';
import { cleanUrl } from '../utils/index.js';
import { BaseClient } from './base.client.js';

/**
 * Client for managing user signup and registration
 */
export class SignupClient extends BaseClient {
  /**
   * The URL to complete the signup process
   */
  readonly completeUrl: string;

  /**
   * Creates a new signup client
   * @param options - The client options
   */
  constructor(protected override readonly options: BaseClientOptions) {
    super({
      ...options,
      path: cleanUrl(options.path + '/signup'),
    });
    this.completeUrl = options.host + '/join/complete';
  }

  /**
   * Initiates the signup process for a new user
   * @param data - The signup data including email and contribution details.
   * A contribution or one-time payment with a `payment` object names how it
   * is paid. Only a provider that sends the member away then leaves the
   * signup to complete
   * @returns Payment flow parameters for completing signup
   */
  async start(
    data: SignupData | SignupV2Data
  ): Promise<PaymentFlowResult | undefined> {
    const { data: responseData } = await this.fetch.post<
      Serial<PaymentFlowResult> | undefined
    >('', data);
    return responseData;
  }

  /**
   * Completes the signup process with user details
   * @param data - The completion data including name and payment details,
   * or the `payment` object of a signup that was started with one
   */
  async complete(
    data: CompleteSignupData | CompletePaymentFlowV2Data
  ): Promise<void> {
    await this.fetch.post(
      '/complete',
      'payment' in data
        ? data
        : {
            paymentFlowId: data.paymentFlowId,
            firstname: data.firstname,
            lastname: data.lastname,
            vatNumber: data.vatNumber,
          }
    );
  }

  /**
   * Confirms a user's email address
   * @param joinFlowId - The join flow ID from the confirmation email
   * @returns Where to send the member next
   */
  async confirmEmail(
    joinFlowId: string | string[]
  ): Promise<ConfirmSignupResult> {
    const { data } = await this.fetch.post<ConfirmSignupResult>(
      '/confirm-email',
      { joinFlowId }
    );
    return data;
  }
}
