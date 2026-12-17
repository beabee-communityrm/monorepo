import { PaymentFlowParamsV2, PaymentMethod } from '@beabee/beabee-common';

import { BadRequestError } from '#errors/index';
import {
  CompletedPaymentFlowV2,
  PaymentFlowForm,
  PaymentFlowSetupV2,
  UpdateContributionResult,
} from '#type/index';

import { PaymentFlowProviderV2 } from './PaymentFlowProviderV2.js';

/** Records a contribution that is paid outside of beabee */
export class ManualFlowProviderV2 extends PaymentFlowProviderV2 {
  static readonly needsAdmin = true;

  /**
   * There is nothing to set up outside beabee, so the flow runs on what the
   * admin sent: the source and the reference
   * @param form - What the payment is for
   * @param params - The manual params
   * @returns Where the contribution is paid from
   */
  /**
   * Check that the flow is one a manual payment can pay for
   * @param form - What the payment is for
   */
  static async checkPaymentFlow(form: PaymentFlowForm): Promise<void> {
    if (form.action === 'create-one-time-payment') {
      throw new BadRequestError(
        'One-time payments are not supported for manual payments'
      );
    }
  }

  async setupPaymentFlow(
    form: PaymentFlowForm,
    params: PaymentFlowParamsV2
  ): Promise<PaymentFlowSetupV2> {
    if (params.method !== PaymentMethod.Manual) {
      throw new Error(`${params.method} is not a manual payment method`);
    }
    return {
      status: 'complete',
      customerId: params.reference || null,
      mandateId: params.source || null,
    };
  }

  /**
   * Store where the contribution is paid from and set the contribution if
   * the payment is for one
   * @param form - What the payment is for
   * @param completedFlow - Where the contribution is paid from
   * @returns The contribution, applied straight away
   */
  async processPaymentFlow(
    form: PaymentFlowForm,
    completedFlow: CompletedPaymentFlowV2
  ): Promise<UpdateContributionResult | undefined> {
    if (form.action === 'create-one-time-payment') {
      throw new Error(
        'One-time payments are not supported for manual payments'
      );
    }

    this.provider.account.customerId = completedFlow.customerId;
    this.provider.account.mandateId = completedFlow.mandateId;
    await this.provider.save();

    if (form.action === 'start-contribution') {
      return await this.provider.processUpdateContribution({
        ...form,
        payFee: false,
        prorate: false,
      });
    }
  }
}
