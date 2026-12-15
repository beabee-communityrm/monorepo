import { PaymentFlowParamsV2, PaymentMethod } from '@beabee/beabee-common';

import gocardless from '#lib/gocardless';
import { log as mainLogger } from '#logging';
import { PaymentFlow } from '#models/index';
import {
  CompletedPaymentFlowV2,
  PaymentFlowForm,
  PaymentFlowSetupV2,
  UpdateContributionResult,
} from '#type/index';

import { PaymentFlowProviderV2 } from './PaymentFlowProviderV2.js';

const log = mainLogger.child({ app: 'gc-payment-flow-provider-v2' });

/** Sets up a direct debit mandate through GoCardless's redirect flow */
export class GCFlowProviderV2 extends PaymentFlowProviderV2 {
  /**
   * Send the member to GoCardless to set up a mandate
   * @param form - What the payment is for
   * @param params - The GoCardless params
   * @param flowId - The ID the redirect flow is tied to
   * @returns The redirect
   */
  async setupPaymentFlow(
    form: PaymentFlowForm,
    params: PaymentFlowParamsV2,
    flowId: string
  ): Promise<PaymentFlowSetupV2> {
    if (params.method !== PaymentMethod.GoCardlessDirectDebit) {
      throw new Error(`${params.method} is not a GoCardless payment method`);
    }

    const redirectFlow = await gocardless.redirectFlows.create({
      session_token: flowId,
      success_redirect_url: params.returnUrl,
    });
    log.info('Created redirect flow ' + redirectFlow.id);

    return {
      status: 'redirect',
      id: redirectFlow.id!,
      redirectUrl: redirectFlow.redirect_url!,
    };
  }

  /**
   * Pick up the flow after the member has set up the mandate
   * @param flow - The flow as it was stored when the member was sent away
   * @returns The customer and the mandate GoCardless created
   */
  async completePaymentFlow(
    flow: PaymentFlow<PaymentFlowParamsV2>
  ): Promise<CompletedPaymentFlowV2> {
    const redirectFlow = await gocardless.redirectFlows.complete(
      flow.paymentFlowId,
      { session_token: flow.id }
    );
    log.info('Completed redirect flow ' + redirectFlow.id);

    return {
      customerId: redirectFlow.links!.customer!,
      mandateId: redirectFlow.links!.mandate!,
    };
  }

  /**
   * Take over the mandate and start the contribution if the payment is for
   * one. A contribution that runs on the previous mandate moves to the new
   * one
   * @param form - What the payment is for
   * @param completedFlow - The customer and the mandate
   * @returns The contribution it started
   */
  async processPaymentFlow(
    form: PaymentFlowForm,
    completedFlow: CompletedPaymentFlowV2
  ): Promise<UpdateContributionResult | undefined> {
    if (form.action === 'create-one-time-payment') {
      throw new Error('One-time payments are not supported with GoCardless');
    }

    const { contribution, account } = this.provider;
    log.info('Update payment source for ' + account.contactId);

    const hadSubscription = !!contribution.subscriptionId;
    const mandateId = account.mandateId;

    contribution.subscriptionId = null;
    account.customerId = completedFlow.customerId;
    account.mandateId = completedFlow.mandateId;

    // Save before cancelling to stop the webhook triggering a cancelled email
    await this.provider.save();

    if (mandateId) {
      // This will also cancel the subscription
      await gocardless.mandates.cancel(mandateId);
    }

    if (hadSubscription && contribution.period && contribution.monthlyAmount) {
      await this.provider.processUpdateContribution({
        monthlyAmount: contribution.monthlyAmount,
        period: contribution.period,
        payFee: !!contribution.payFee,
        prorate: false,
      });
    }

    if (form.action === 'start-contribution') {
      return await this.provider.processUpdateContribution({
        ...form,
        prorate: false,
      });
    }
  }

  /**
   * Cancel a mandate that was set up for a flow that was not carried out
   * @param completedFlow - The customer and the mandate
   */
  async discardPaymentFlow(
    completedFlow: CompletedPaymentFlowV2
  ): Promise<void> {
    if (completedFlow.mandateId) {
      log.info('Cancel unused mandate ' + completedFlow.mandateId);
      await gocardless.mandates.cancel(completedFlow.mandateId);
    }
  }
}
