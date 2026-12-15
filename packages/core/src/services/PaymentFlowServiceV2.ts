import { PaymentFlowParamsV2, PaymentMethod } from '@beabee/beabee-common';

import { randomUUID } from 'node:crypto';

import { getRepository } from '#database';
import { CantUpdateContributionError, NotFoundError } from '#errors/index';
import { log as mainLogger } from '#logging';
import { Contact, ContactPaymentAccount, PaymentFlow } from '#models/index';
import {
  GCFlowProviderV2,
  ManualFlowProviderV2,
  PaymentFlowProviderV2,
} from '#providers/payment-flow/index';
import { PaymentProvider } from '#providers/payment/index';
import PaymentService from '#services/PaymentService';
import {
  CompletedPaymentFlowV2,
  PaymentFlowForm,
  PaymentFlowResultV2,
  UpdateContributionResult,
} from '#type/index';
import { PaymentProviderName } from '#type/payment-provider-name';
import { getPaymentProviderName, isPaymentFlowParamsV2 } from '#utils/payment';

const log = mainLogger.child({ app: 'payment-flow-service-v2' });

const PaymentFlowProvidersV2 = {
  [PaymentProviderName.GoCardless]: GCFlowProviderV2,
  [PaymentProviderName.Manual]: ManualFlowProviderV2,
};

/**
 * Takes a contact through a payment flow whose request names how it is paid
 * in its params: a contribution, a one-time payment or a new payment method
 */
class PaymentFlowServiceV2 {
  /**
   * Whether only an admin may start a payment flow that is paid this way
   * @param method The payment method the request names
   */
  needsAdmin(method: PaymentMethod | undefined): boolean {
    return !!method && !!this.flowProviderClass(method)?.needsAdmin;
  }

  /**
   * Start a payment flow for a contact. A provider that sends the member
   * away first has the flow completed when they return, any other flow is
   * carried out straight away
   *
   * @param contact The contact
   * @param form What the payment is for
   * @param params How it is paid
   * @returns How the flow went
   */
  async startPaymentFlow(
    contact: Contact,
    form: PaymentFlowForm,
    params: PaymentFlowParamsV2
  ): Promise<PaymentFlowResultV2> {
    log.info('Start payment flow for contact ' + contact.id, { form });

    if (
      !(await this.canReplacePaymentMethod(contact, form, params.method)) ||
      !(await PaymentService.canProcessPaymentFlow(
        contact,
        form,
        params.method
      ))
    ) {
      throw new CantUpdateContributionError();
    }

    const flowId = randomUUID();
    const flowProvider = await this.getFlowProvider(contact, params.method);
    const flowSetup = await flowProvider.setupPaymentFlow(form, params, flowId);

    if (flowSetup.status === 'redirect') {
      await getRepository<PaymentFlow<PaymentFlowParamsV2>>(PaymentFlow).save({
        id: flowId,
        paymentFlowId: flowSetup.id,
        form,
        params,
      });
      return { status: 'redirect', redirectUrl: flowSetup.redirectUrl };
    }

    const result = await this.processPaymentFlow(
      contact,
      form,
      params.method,
      flowSetup
    );
    return { status: 'done', ...(result && { result }) };
  }

  /**
   * Complete a payment flow after the member has returned from the redirect
   * its provider sent them on
   *
   * @param contact The contact
   * @param paymentFlowId The provider's ID for the redirect
   * @returns How the flow went
   */
  async completePaymentFlow(
    contact: Contact,
    paymentFlowId: string
  ): Promise<PaymentFlowResultV2> {
    const flowRepository =
      getRepository<PaymentFlow<PaymentFlowParamsV2>>(PaymentFlow);
    const flow = await flowRepository.findOneBy({ paymentFlowId });
    // The table also holds the flows of PaymentFlowService
    if (!flow || !isPaymentFlowParamsV2(flow.params)) {
      throw new NotFoundError();
    }
    const { form, params } = flow;

    // Only one request gets to complete a flow
    const lock = await flowRepository.update(
      { id: flow.id, processing: false },
      { processing: true }
    );
    if (lock.affected === 0) {
      return { status: 'done' };
    }

    log.info('Complete payment flow for contact ' + contact.id, { form });

    // The contribution can have changed while the member was away
    if (!(await this.canReplacePaymentMethod(contact, form, params.method))) {
      throw new CantUpdateContributionError();
    }

    const flowProvider = await this.getFlowProvider(contact, params.method);
    const completedFlow = await flowProvider.completePaymentFlow(flow);

    try {
      if (
        !(await PaymentService.canProcessPaymentFlow(
          contact,
          form,
          params.method
        ))
      ) {
        throw new CantUpdateContributionError();
      }

      const result = await this.processPaymentFlow(
        contact,
        form,
        params.method,
        completedFlow
      );
      return { status: 'done', ...(result && { result }) };
    } catch (err) {
      await this.discardUnusedPaymentFlow(
        contact,
        form,
        params.method,
        flowProvider,
        completedFlow
      );
      throw err;
    }
  }

  /**
   * Whether a payment flow may replace the contact's payment method: only
   * with a method of the provider that has their contribution. Changing
   * provider takes a new contribution, and without one there is no payment
   * method to replace
   */
  private async canReplacePaymentMethod(
    contact: Contact,
    form: PaymentFlowForm,
    method: PaymentMethod
  ): Promise<boolean> {
    return (
      form.action !== 'update-payment-method' ||
      (await PaymentService.getContribution(contact)).provider ===
        getPaymentProviderName(method)
    );
  }

  /** The flow provider of a payment method, if its provider has one */
  private flowProviderClass(method: PaymentMethod) {
    const providerName = getPaymentProviderName(method);
    return providerName in PaymentFlowProvidersV2
      ? PaymentFlowProvidersV2[
          providerName as keyof typeof PaymentFlowProvidersV2
        ]
      : undefined;
  }

  /**
   * Get the flow provider of a payment method for a contact's provider
   * @param method The payment method
   * @param provider The contact's payment provider
   */
  private flowProvider(
    method: PaymentMethod,
    provider: PaymentProvider
  ): PaymentFlowProviderV2 {
    const FlowProvider = this.flowProviderClass(method);
    if (!FlowProvider) {
      throw new Error(`${method} has no payment flow provider`);
    }
    return new FlowProvider(provider);
  }

  private async getFlowProvider(
    contact: Contact,
    method: PaymentMethod
  ): Promise<PaymentFlowProviderV2> {
    return this.flowProvider(
      method,
      await PaymentService.getProvider(contact, getPaymentProviderName(method))
    );
  }

  /**
   * Have the contact's provider carry out a payment flow, once what the
   * contact had before is released
   */
  private async processPaymentFlow(
    contact: Contact,
    form: PaymentFlowForm,
    method: PaymentMethod,
    completedFlow: CompletedPaymentFlowV2
  ): Promise<UpdateContributionResult | undefined> {
    return await PaymentService.applyPaymentFlow(
      contact,
      form,
      method,
      (provider) =>
        this.flowProvider(method, provider).processPaymentFlow(
          form,
          completedFlow
        )
    );
  }

  /**
   * Remove what a member set up for a payment flow that then failed, unless
   * the contact pays with it now. A payment method whose contribution never
   * started would otherwise stay behind as one nobody asked to save
   *
   * @param contact The contact
   * @param form What the payment was for
   * @param method The payment method the flow was started with
   * @param flowProvider The provider the member set the flow up with
   * @param completedFlow What the flow was going to run on
   */
  private async discardUnusedPaymentFlow(
    contact: Contact,
    form: PaymentFlowForm,
    method: PaymentMethod,
    flowProvider: PaymentFlowProviderV2,
    completedFlow: CompletedPaymentFlowV2
  ): Promise<void> {
    const providerName = getPaymentProviderName(method);
    const account = await getRepository(ContactPaymentAccount).findOneBy({
      contactId: contact.id,
      provider: providerName,
    });
    const mandateStored =
      !!completedFlow.mandateId &&
      account?.mandateId === completedFlow.mandateId;
    const mandateInUse =
      mandateStored &&
      (form.action !== 'start-contribution' ||
        !!(await PaymentService.getContribution(contact)).subscriptionId);

    if (!mandateInUse) {
      log.info('Discard unused payment flow for contact ' + contact.id);
      // Forget the mandate first, so the provider's webhook for its removal
      // finds nothing to cancel
      if (mandateStored) {
        await PaymentService.updateAccount(contact, providerName, {
          mandateId: null,
        });
      }
      await flowProvider.discardPaymentFlow(completedFlow);
    }
  }
}

export const paymentFlowServiceV2 = new PaymentFlowServiceV2();
export default paymentFlowServiceV2;
