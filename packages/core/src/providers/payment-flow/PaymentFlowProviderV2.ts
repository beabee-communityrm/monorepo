import { PaymentFlowParamsV2 } from '@beabee/beabee-common';

import { PaymentFlow } from '#models/index';
import {
  CompletedPaymentFlowV2,
  PaymentFlowForm,
  PaymentFlowSetupV2,
  UpdateContributionResult,
} from '#type/index';

import type { PaymentProvider } from '../payment/PaymentProvider.js';

/**
 * Takes a contact through a payment flow at one provider: sets the flow up,
 * picks it up when the member returns and carries it out. It works on the
 * contribution and account of the contact's payment provider
 */
export abstract class PaymentFlowProviderV2 {
  /** Whether only an admin may start a payment flow with this provider */
  static readonly needsAdmin: boolean = false;

  /** @param provider The contact's payment provider */
  constructor(protected readonly provider: PaymentProvider) {}

  /**
   * Set up a payment flow, without changing anything the contact has. A
   * provider that sends the member away answers with the redirect, any other
   * with what the flow runs on
   * @param form - What the payment is for
   * @param params - How it is paid
   * @param flowId - The ID a flow is recognised by when the member returns
   * @returns How far the flow got
   */
  abstract setupPaymentFlow(
    form: PaymentFlowForm,
    params: PaymentFlowParamsV2,
    flowId: string
  ): Promise<PaymentFlowSetupV2>;

  /**
   * Pick up a payment flow the member returns from a redirect for. Only a
   * provider that redirects has one
   * @param flow - The flow as it was stored when the member was sent away
   * @returns What the flow runs on
   */
  async completePaymentFlow(
    flow: PaymentFlow<PaymentFlowParamsV2>
  ): Promise<CompletedPaymentFlowV2> {
    throw new Error(`Payment flow ${flow.id} has no redirect to return from`);
  }

  /**
   * Carry out a payment flow: store what it runs on and do what it is for
   * @param form - What the payment is for
   * @param completedFlow - What the flow runs on
   * @returns The contribution it started, if it is for one
   */
  abstract processPaymentFlow(
    form: PaymentFlowForm,
    completedFlow: CompletedPaymentFlowV2
  ): Promise<UpdateContributionResult | undefined>;

  /**
   * Remove at the provider what a payment flow was set up to run on, when
   * the flow was not carried out. Only a provider that sets something up
   * beforehand has anything to remove
   * @param completedFlow - What the flow was going to run on
   */
  async discardPaymentFlow(
    completedFlow: CompletedPaymentFlowV2
  ): Promise<void> {}
}
