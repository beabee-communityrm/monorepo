import { PaymentFlowParamsV2, PaymentMethod } from '@beabee/beabee-common';

import axios from 'axios';
import type { RedirectFlow } from 'gocardless-nodejs';

import { BadRequestError, PaymentFailedError } from '#errors/index';
import gocardless from '#lib/gocardless';
import { log as mainLogger } from '#logging';
import { PaymentFlow } from '#models/index';
import {
  CompletedPaymentFlowData,
  CompletedPaymentFlowV2,
  PaymentFlowForm,
  PaymentFlowRedirectV2,
  PaymentFlowSetupV2,
  UpdateContributionResult,
} from '#type/index';

import { PaymentFlowProviderV2 } from './PaymentFlowProviderV2.js';

const log = mainLogger.child({ app: 'gc-payment-flow-provider-v2' });

/**
 * Get GoCardless's reason for not completing a redirect flow: it has no
 * mandate for a flow the member did not finish
 */
function getRedirectFlowFailure(err: unknown): string | undefined {
  const error = axios.isAxiosError(err) && err.response?.data?.error;
  return error?.type === 'invalid_state'
    ? error.errors?.[0]?.reason || error.type
    : undefined;
}

/** Sets up a direct debit mandate through GoCardless's redirect flow */
export class GCFlowProviderV2 extends PaymentFlowProviderV2 {
  /**
   * Check that the flow is one a direct debit can pay for
   * @param form - What the payment is for
   */
  static async checkPaymentFlow(form: PaymentFlowForm): Promise<void> {
    if (form.action === 'create-one-time-payment') {
      throw new BadRequestError(
        'One-time payments are not supported with GoCardless'
      );
    }
  }

  /**
   * Create the redirect flow the member sets up a mandate on
   * @param params - The GoCardless params
   * @param flowId - The ID the redirect flow is tied to
   * @returns The redirect
   */
  static async redirectPaymentFlow(
    params: PaymentFlowParamsV2,
    flowId: string
  ): Promise<PaymentFlowRedirectV2> {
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
   * @throws PaymentFailedError if GoCardless has no mandate for the flow
   */
  static async completePaymentFlow(
    flow: PaymentFlow<PaymentFlowParamsV2>
  ): Promise<CompletedPaymentFlowV2> {
    let redirectFlow: RedirectFlow;
    try {
      redirectFlow = await gocardless.redirectFlows.complete(
        flow.paymentFlowId,
        { session_token: flow.id }
      );
    } catch (err) {
      const reason = getRedirectFlowFailure(err);
      throw reason ? new PaymentFailedError(reason) : err;
    }
    log.info('Completed redirect flow ' + redirectFlow.id);

    return {
      customerId: redirectFlow.links!.customer!,
      mandateId: redirectFlow.links!.mandate!,
    };
  }

  /**
   * Get the name and address the member gave GoCardless
   * @param flow - The stored flow
   * @param completedFlow - The customer and the mandate
   * @returns The details, or none for a flow that was not completed
   */
  static async getContactData(
    flow: PaymentFlow<PaymentFlowParamsV2>,
    completedFlow?: CompletedPaymentFlowV2
  ): Promise<Partial<CompletedPaymentFlowData>> {
    if (!completedFlow?.customerId) {
      return {};
    }
    const customer = await gocardless.customers.get(completedFlow.customerId);
    return {
      firstname: customer.given_name || '',
      lastname: customer.family_name || '',
      billingAddress: {
        line1: customer.address_line1 || '',
        line2: customer.address_line2 || undefined,
        city: customer.city || '',
        postcode: customer.postal_code || '',
      },
    };
  }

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
    return await GCFlowProviderV2.redirectPaymentFlow(params, flowId);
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
    log.info('Update payment source for ' + this.contact.id);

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
