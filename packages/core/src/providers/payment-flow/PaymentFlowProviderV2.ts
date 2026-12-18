import { PaymentFlowParamsV2 } from '@beabee/beabee-common';

import { randomUUID } from 'node:crypto';

import { BadRequestError } from '#errors/index';
import { Contact, PaymentFlow } from '#models/index';
import {
  CompletedPaymentFlowData,
  CompletedPaymentFlowV2,
  PaymentFlowForm,
  PaymentFlowRedirectV2,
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

  /** Whether a one-time payment can be paid through this provider */
  static readonly takesOneTimePayments: boolean = true;

  /**
   * @param contact The contact
   * @param provider The contact's payment provider
   */
  constructor(
    protected readonly contact: Contact,
    protected readonly provider: PaymentProvider
  ) {}

  /**
   * Check that a payment flow can be started as its params say. Nothing is
   * stored for a flow before it has passed
   * @param form - What the payment is for
   * @param params - How it is paid
   * @param storedAt - When the flow was stored, for one that is started
   * later
   */
  static async checkPaymentFlow(
    form: PaymentFlowForm,
    params: PaymentFlowParamsV2,
    storedAt?: Date
  ): Promise<void> {
    if (
      form.action === 'create-one-time-payment' &&
      !this.takesOneTimePayments
    ) {
      throw new BadRequestError(
        `One-time payments are not supported with ${params.method}`
      );
    }
  }

  /**
   * Get the ID of the flow that params start. Params that may start one
   * flow only always give the same ID, so a second flow can't be stored
   * @param params - How the payment is paid
   * @returns The ID, in the form of a UUID
   */
  static getPaymentFlowId(params: PaymentFlowParamsV2): string {
    return randomUUID();
  }

  /**
   * Create the redirect a member sets a payment flow up on. Only a provider
   * that sends the member away has one
   * @param params - How the payment is paid
   * @param flowId - The ID a flow is recognised by when the member returns
   * @returns The redirect, if the provider has one
   */
  static async redirectPaymentFlow(
    params: PaymentFlowParamsV2,
    flowId: string
  ): Promise<PaymentFlowRedirectV2 | undefined> {
    return undefined;
  }

  /**
   * Pick up a payment flow the member returns from a redirect for. Only a
   * provider that redirects has one
   * @param flow - The flow as it was stored when the member was sent away
   * @returns What the flow runs on
   * @throws PaymentFailedError if the member did not set the payment up
   */
  static async completePaymentFlow(
    flow: PaymentFlow<PaymentFlowParamsV2>
  ): Promise<CompletedPaymentFlowV2> {
    throw new Error(`Payment flow ${flow.id} has no redirect to return from`);
  }

  /**
   * Get what the provider knows about the person behind a stored payment
   * flow, for the contact that is created for them
   * @param flow - The stored flow
   * @param completedFlow - What the flow runs on, if the member set it up on
   * a redirect
   * @returns The details the provider has
   */
  static async getContactData(
    flow: PaymentFlow<PaymentFlowParamsV2>,
    completedFlow?: CompletedPaymentFlowV2
  ): Promise<Partial<CompletedPaymentFlowData>> {
    return {};
  }

  /**
   * Set up a payment flow, without changing what the contact pays with. A
   * provider that sends the member away answers with the redirect, any other
   * with what the flow runs on. A payment that is declined throws and leaves
   * nothing behind but the contact's customer at the provider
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

  /**
   * Cancel a one-time payment that still waits for the authentication it was
   * started with
   * @param paymentId - The provider's ID for the payment
   * @returns Whether the payment was cancelled
   */
  async cancelAbandonedPayment(paymentId: string): Promise<boolean> {
    return false;
  }
}
