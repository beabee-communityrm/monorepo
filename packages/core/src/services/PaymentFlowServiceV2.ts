import {
  PaymentFlowParams,
  PaymentFlowParamsV2,
  PaymentMethod,
} from '@beabee/beabee-common';

import { subMinutes } from 'date-fns/subMinutes';
import { LessThan } from 'typeorm';

import { getRepository } from '#database';
import {
  CantUpdateContributionError,
  NotFoundError,
  PaymentFailedError,
  TOKEN_USED_SUBCODE,
} from '#errors/index';
import { log as mainLogger } from '#logging';
import {
  Contact,
  ContactPaymentAccount,
  Payment,
  PaymentFlow,
} from '#models/index';
import {
  GCFlowProviderV2,
  ManualFlowProviderV2,
  PaymentFlowProviderV2,
  StripeFlowProviderV2,
} from '#providers/payment-flow/index';
import EmailService from '#services/EmailService';
import PaymentService from '#services/PaymentService';
import {
  CompletedPaymentFlowV2,
  PaymentFlowForm,
  PaymentFlowResultV2,
  StoredPaymentFlow,
  TakenPaymentFlow,
  UpdateContributionResult,
} from '#type/index';
import { PaymentProviderName } from '#type/payment-provider-name';
import { isDuplicateIndex } from '#utils/db';
import {
  calcRenewalDate,
  getPaymentProviderName,
  isPaymentFlowParamsV2,
  isPaymentFlowV2,
} from '#utils/payment';

const log = mainLogger.child({ app: 'payment-flow-service-v2' });

const PaymentFlowProvidersV2 = {
  [PaymentProviderName.GoCardless]: GCFlowProviderV2,
  [PaymentProviderName.Manual]: ManualFlowProviderV2,
  [PaymentProviderName.Stripe]: StripeFlowProviderV2,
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
    return (
      !!method &&
      PaymentFlowProvidersV2[getPaymentProviderName(method)].needsAdmin
    );
  }

  /**
   * Start a payment flow for a contact. A provider that sends the member
   * away first has the flow completed when they return, and a payment method
   * that waits for the member's authentication replaces nothing until
   * completeAuthenticatedPaymentFlow hears of it. A one-time payment is taken
   * while the flow is set up. Any other flow is carried out straight away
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

    if (!(await this.canStartPaymentFlow(contact, form, params.method))) {
      throw new CantUpdateContributionError();
    }

    // The flow is taken, as this request carries it out
    const flowId = await this.insertPaymentFlow(form, params, true);
    return await this.setupAndProcessPaymentFlow(contact, form, params, flowId);
  }

  /**
   * Store a payment flow for someone who is not a contact yet. It is checked
   * as far as that goes without one. A provider that sends the member away
   * gets its redirect created, nothing else is set up at the provider until
   * startTakenPaymentFlow
   *
   * @param form What the payment is for
   * @param params How it is paid
   * @returns The stored flow
   */
  async storePaymentFlow(
    form: PaymentFlowForm,
    params: PaymentFlowParamsV2
  ): Promise<StoredPaymentFlow> {
    log.info('Store payment flow', { form });
    const id = await this.insertPaymentFlow(form, params, false);

    const providerName = getPaymentProviderName(params.method);
    const redirect = await PaymentFlowProvidersV2[
      providerName
    ].redirectPaymentFlow(params, id);
    if (!redirect) {
      return { id };
    }
    await getRepository(PaymentFlow).update(id, { paymentFlowId: redirect.id });
    return { id, redirectUrl: redirect.redirectUrl };
  }

  /**
   * Take a stored payment flow for the person who is about to become a
   * contact. A flow the member set up on a redirect is picked up from there.
   * Only the first call gets the flow
   *
   * @param flowId The ID of the payment flow
   * @returns The flow with what its provider knows about the person, or
   * nothing if the flow is taken already
   * @throws PaymentFailedError if the member did not set the payment up
   */
  async takeStoredPaymentFlow(
    flowId: string
  ): Promise<TakenPaymentFlow | undefined> {
    const flowRepository =
      getRepository<PaymentFlow<PaymentFlowParams | PaymentFlowParamsV2>>(
        PaymentFlow
      );
    const flow = await flowRepository.findOneBy({ id: flowId });
    // The table also holds the flows of PaymentFlowService
    if (!flow || !isPaymentFlowV2(flow)) {
      throw new NotFoundError();
    }

    // The flow's date becomes the time it was taken: completePaidPaymentFlow
    // tells by it whether this request can still be running
    const lock = await flowRepository.update(
      { id: flow.id, processing: false },
      { processing: true, date: new Date() }
    );
    if (lock.affected === 0) {
      return;
    }

    const FlowProvider =
      PaymentFlowProvidersV2[getPaymentProviderName(flow.params.method)];
    // Only a flow that sent the member away has the provider's ID for it
    const completedFlow = flow.paymentFlowId
      ? await FlowProvider.completePaymentFlow(flow)
      : undefined;
    return {
      flow,
      ...(completedFlow && { completedFlow }),
      contactData: await FlowProvider.getContactData(flow, completedFlow),
    };
  }

  /**
   * Start a taken payment flow for the contact its member has become. A flow
   * that was set up on a redirect is carried out, any other goes on as
   * startPaymentFlow does
   *
   * @param contact The contact
   * @param takenFlow The flow as takeStoredPaymentFlow returned it
   * @returns How the flow went
   */
  async startTakenPaymentFlow(
    contact: Contact,
    takenFlow: TakenPaymentFlow
  ): Promise<PaymentFlowResultV2> {
    const { flow, completedFlow } = takenFlow;
    const { form, params } = flow;
    log.info('Start taken payment flow for contact ' + contact.id, { form });

    if (completedFlow) {
      return await this.processCompletedPaymentFlow(
        contact,
        form,
        params.method,
        completedFlow
      );
    }

    if (!(await this.canStartPaymentFlow(contact, form, params.method))) {
      throw new CantUpdateContributionError();
    }

    // Its params can have stopped being good for a flow since it was stored
    const providerName = getPaymentProviderName(params.method);
    await PaymentFlowProvidersV2[providerName].checkPaymentFlow(
      form,
      params,
      flow.date
    );
    return await this.setupAndProcessPaymentFlow(
      contact,
      form,
      params,
      flow.id
    );
  }

  /**
   * Check a payment flow and store it. Params that may start one flow only
   * give the same ID again, so a second flow with them ends here
   *
   * @param form What the payment is for
   * @param params How it is paid
   * @param processing Whether the flow is taken already
   * @returns The ID of the payment flow
   */
  private async insertPaymentFlow(
    form: PaymentFlowForm,
    params: PaymentFlowParamsV2,
    processing: boolean
  ): Promise<string> {
    const FlowProvider =
      PaymentFlowProvidersV2[getPaymentProviderName(params.method)];
    await FlowProvider.checkPaymentFlow(form, params);

    const flowId = FlowProvider.getPaymentFlowId(params);
    try {
      await getRepository<PaymentFlow<PaymentFlowParamsV2>>(PaymentFlow).insert(
        { id: flowId, paymentFlowId: '', form, params, processing }
      );
    } catch (err) {
      throw isDuplicateIndex(err, 'id')
        ? new PaymentFailedError(TOKEN_USED_SUBCODE)
        : err;
    }
    return flowId;
  }

  /**
   * Set up a payment flow that is stored and taken, and carry it out as far
   * as it goes without the member
   *
   * @param contact The contact
   * @param form What the payment is for
   * @param params How it is paid
   * @param flowId The ID of the payment flow
   * @returns How the flow went
   */
  private async setupAndProcessPaymentFlow(
    contact: Contact,
    form: PaymentFlowForm,
    params: PaymentFlowParamsV2,
    flowId: string
  ): Promise<PaymentFlowResultV2> {
    const flowRepository =
      getRepository<PaymentFlow<PaymentFlowParamsV2>>(PaymentFlow);
    const flowProvider = await this.getFlowProvider(contact, params.method);
    const flowSetup = await flowProvider.setupPaymentFlow(form, params, flowId);

    if (flowSetup.status === 'redirect') {
      // The flow is let go, for completePaymentFlow to take
      await flowRepository.update(flowId, {
        paymentFlowId: flowSetup.id,
        processing: false,
      });
      return { status: 'redirect', redirectUrl: flowSetup.redirectUrl };
    }

    // A one-time payment changes nothing the contact has
    if (flowSetup.paymentId) {
      if (flowSetup.clientSecret) {
        // cancelAbandonedPayments finds the flow by the payment that waits
        // for the member
        await flowRepository.update(flowId, {
          paymentFlowId: flowSetup.paymentId,
        });
        return {
          status: 'requires-action',
          clientSecret: flowSetup.clientSecret,
        };
      }
      return { status: 'done' };
    }

    // A new payment method that waits for the member replaces nothing yet.
    // The flow is let go, for completeAuthenticatedPaymentFlow to take
    if (flowSetup.clientSecret && !flowSetup.subscription) {
      await flowRepository.update(flowId, { processing: false });
      return {
        status: 'requires-action',
        clientSecret: flowSetup.clientSecret,
      };
    }

    const result = await this.processPaymentFlow(
      contact,
      form,
      params.method,
      flowProvider,
      flowSetup
    );

    if (flowSetup.clientSecret) {
      return {
        status: 'requires-action',
        clientSecret: flowSetup.clientSecret,
      };
    }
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
    // A flow that didn't send the member away has no ID to return with
    const flow =
      !!paymentFlowId && (await flowRepository.findOneBy({ paymentFlowId }));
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

    const providerName = getPaymentProviderName(params.method);
    return await this.processCompletedPaymentFlow(
      contact,
      form,
      params.method,
      await PaymentFlowProvidersV2[providerName].completePaymentFlow(flow)
    );
  }

  /**
   * Carry out a payment flow the member set up on a redirect. What they set
   * up is removed again if the contact's providers no longer take the flow
   *
   * @param contact The contact
   * @param form What the payment is for
   * @param method The payment method it is paid with
   * @param completedFlow What the flow runs on
   * @returns How the flow went
   */
  private async processCompletedPaymentFlow(
    contact: Contact,
    form: PaymentFlowForm,
    method: PaymentMethod,
    completedFlow: CompletedPaymentFlowV2
  ): Promise<PaymentFlowResultV2> {
    const flowProvider = await this.getFlowProvider(contact, method);
    if (!(await PaymentService.canProcessPaymentFlow(contact, form, method))) {
      await this.discardUnusedPaymentFlow(
        contact,
        form,
        method,
        flowProvider,
        completedFlow
      );
      throw new CantUpdateContributionError();
    }

    const result = await this.processPaymentFlow(
      contact,
      form,
      method,
      flowProvider,
      completedFlow
    );
    return { status: 'done', ...(result && { result }) };
  }

  /**
   * Carry out a payment flow whose new payment method the member
   * authenticated after the request that started it was answered. It is
   * carried out as that request would have done, once: the first call takes
   * the flow. A contribution whose membership is no longer paid for is not
   * started or changed, and the contact only gets the payment method
   *
   * @param contact The contact
   * @param flowId The ID of the payment flow
   * @param completedFlow The customer and the payment method the provider has
   * set up
   * @returns Whether the flow is a V2 flow. If not, nothing was done
   */
  async completeAuthenticatedPaymentFlow(
    contact: Contact,
    flowId: string,
    completedFlow: CompletedPaymentFlowV2
  ): Promise<boolean> {
    const flowRepository =
      getRepository<PaymentFlow<PaymentFlowParams | PaymentFlowParamsV2>>(
        PaymentFlow
      );
    const flow = await flowRepository.findOneBy({ id: flowId });
    if (!flow || !isPaymentFlowParamsV2(flow.params)) {
      return false;
    }
    const { method } = flow.params;

    // The request that started the flow holds it unless it left the payment
    // method waiting, so a flow it carried out is not carried out again
    const lock = await flowRepository.update(
      { id: flow.id, processing: false },
      { processing: true }
    );
    if (lock.affected === 0) {
      return true;
    }

    log.info('Complete authenticated payment flow for contact ' + contact.id, {
      form: flow.form,
    });

    // The contribution can have changed while the member was away. Nobody
    // is there to authenticate a payment now, so a contribution only starts
    // if the membership is still paid for
    let form = flow.form;
    if (form.action === 'start-contribution') {
      const contribution = await PaymentService.getContribution(contact);
      const renewalDate = calcRenewalDate(contact, contribution);
      const isPaidFor =
        PaymentService.isCollecting(contact, contribution) ||
        (!!renewalDate && renewalDate > new Date());
      if (
        !isPaidFor ||
        !(await PaymentService.canProcessPaymentFlow(contact, form, method))
      ) {
        log.info(
          `The membership of contact ${contact.id} is no longer paid for, dropping the change to their contribution`,
          { form }
        );
        form = { action: 'update-payment-method' };
      }
    }

    const flowProvider = await this.getFlowProvider(contact, method);
    if (
      !(await this.canReplacePaymentMethod(contact, form, method)) ||
      !(await PaymentService.canProcessPaymentFlow(contact, form, method))
    ) {
      log.info(
        `Contact ${contact.id} can no longer replace their payment method, discarding the new one`
      );
      await flowProvider.discardPaymentFlow(completedFlow);
      return true;
    }

    await this.processPaymentFlow(
      contact,
      form,
      method,
      flowProvider,
      completedFlow
    );
    return true;
  }

  /**
   * Carry out a payment flow whose first payment the provider has taken but
   * that the request which started it did not carry out. That request holds
   * the flow, so it is only taken once the request must be over
   *
   * @param contact The contact
   * @param flowId The ID of the payment flow
   * @param completedFlow The customer, the payment method and the
   * subscription the provider has for the flow
   * @throws While the request can still be running: the caller asks again
   * later
   */
  async completePaidPaymentFlow(
    contact: Contact,
    flowId: string,
    completedFlow: CompletedPaymentFlowV2
  ): Promise<void> {
    const flowRepository =
      getRepository<PaymentFlow<PaymentFlowParams | PaymentFlowParamsV2>>(
        PaymentFlow
      );
    const flow = await flowRepository.findOneBy({ id: flowId });
    if (!flow || !isPaymentFlowParamsV2(flow.params)) {
      return;
    }
    const { form } = flow;
    const { method } = flow.params;

    // Taking the flow renews its date, so only one call gets it
    const lock = await flowRepository.update(
      { id: flow.id, date: LessThan(subMinutes(new Date(), 10)) },
      { date: new Date() }
    );
    if (lock.affected === 0) {
      throw new Error(`Payment flow ${flow.id} may still be carried out`);
    }

    log.info('Complete paid payment flow for contact ' + contact.id, { form });

    const flowProvider = await this.getFlowProvider(contact, method);
    // The contact can have started another contribution since
    if (
      PaymentService.isCollecting(
        contact,
        await PaymentService.getContribution(contact)
      ) ||
      !(await PaymentService.canProcessPaymentFlow(contact, form, method))
    ) {
      log.error(
        `Contact ${contact.id} paid for payment flow ${flow.id}, which can no longer be carried out. Its subscription is removed and the payment has to be refunded`,
        { completedFlow }
      );
      await flowProvider.discardPaymentFlow(completedFlow);
      return;
    }

    await this.processPaymentFlow(
      contact,
      form,
      method,
      flowProvider,
      completedFlow
    );
  }

  /**
   * Cancel the one-time payments a member never authenticated, and tell the
   * contacts. A payment that was authenticated or has failed is left as it is
   *
   * @param before When a payment must have been started to count as abandoned
   */
  async cancelAbandonedPayments(before: Date): Promise<void> {
    const flowRepository =
      getRepository<PaymentFlow<PaymentFlowParams | PaymentFlowParamsV2>>(
        PaymentFlow
      );

    for (const flow of await flowRepository.findBy({
      date: LessThan(before),
    })) {
      // Only a flow that waits for authentication points at a payment
      if (
        !isPaymentFlowParamsV2(flow.params) ||
        flow.form.action !== 'create-one-time-payment' ||
        !flow.paymentFlowId
      ) {
        continue;
      }

      const payment = await getRepository(Payment).findOne({
        where: { id: flow.paymentFlowId },
        relations: { contact: true },
      });
      const contact = payment?.contact;
      if (!payment?.isPending || !contact) continue;

      const flowProvider = await this.getFlowProvider(
        contact,
        flow.params.method
      );
      if (await flowProvider.cancelAbandonedPayment(payment.id)) {
        log.info('Cancelled abandoned payment for contact ' + contact.id);
        await EmailService.sendTemplateToContact(
          'one-time-donation-failed',
          contact,
          { amount: payment.amount }
        );
        await flowRepository.delete(flow.id);
      }
    }
  }

  /**
   * Whether a payment flow may be started for a contact: the providers
   * involved take it, and a flow that replaces a payment method has one to
   * replace
   */
  private async canStartPaymentFlow(
    contact: Contact,
    form: PaymentFlowForm,
    method: PaymentMethod
  ): Promise<boolean> {
    return (
      (await this.canReplacePaymentMethod(contact, form, method)) &&
      (await PaymentService.canProcessPaymentFlow(contact, form, method))
    );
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

  private async getFlowProvider(
    contact: Contact,
    method: PaymentMethod
  ): Promise<PaymentFlowProviderV2> {
    const providerName = getPaymentProviderName(method);
    return new PaymentFlowProvidersV2[providerName](
      contact,
      await PaymentService.getProvider(contact, providerName)
    );
  }

  /**
   * Have the contact's provider carry out a payment flow, once what the
   * contact had before is released. What was set up for the flow is removed
   * again if that fails, unless the contact has paid for it: such a flow is
   * left for completePaidPaymentFlow
   *
   * @param contact The contact
   * @param form What the payment is for
   * @param method The payment method it is paid with
   * @param flowProvider The provider the flow was set up with
   * @param completedFlow What the flow runs on
   * @returns The contribution the flow started, if it is for one
   */
  private async processPaymentFlow(
    contact: Contact,
    form: PaymentFlowForm,
    method: PaymentMethod,
    flowProvider: PaymentFlowProviderV2,
    completedFlow: CompletedPaymentFlowV2
  ): Promise<UpdateContributionResult | undefined> {
    const FlowProvider = PaymentFlowProvidersV2[getPaymentProviderName(method)];
    try {
      return await PaymentService.applyPaymentFlow(
        contact,
        form,
        method,
        (provider) =>
          new FlowProvider(contact, provider).processPaymentFlow(
            form,
            completedFlow
          )
      );
    } catch (err) {
      if (!completedFlow.subscription?.isPaid) {
        await this.discardUnusedPaymentFlow(
          contact,
          form,
          method,
          flowProvider,
          completedFlow
        );
      }
      throw err;
    }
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
