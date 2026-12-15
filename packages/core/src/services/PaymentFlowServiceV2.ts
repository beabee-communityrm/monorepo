import {
  PaymentFlowParams,
  PaymentFlowParamsV2,
  PaymentMethod,
} from '@beabee/beabee-common';

import { LessThan } from 'typeorm';

import { getRepository } from '#database';
import {
  CantUpdateContributionError,
  NotFoundError,
  PaymentFailedError,
  TOKEN_USED_SUBCODE,
} from '#errors/index';
import { log as mainLogger } from '#logging';
import { Contact, ContactPaymentAccount, PaymentFlow } from '#models/index';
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
  UpdateContributionResult,
} from '#type/index';
import { PaymentProviderName } from '#type/payment-provider-name';
import { isDuplicateIndex } from '#utils/db';
import { getPaymentProviderName, isPaymentFlowParamsV2 } from '#utils/payment';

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
   * completeAuthenticatedPaymentFlow hears of it. Any other flow is carried
   * out straight away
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

    const flowProvider = await this.getFlowProvider(contact, params.method);
    await flowProvider.checkPaymentFlow(form, params);

    // The flow is stored before it is set up, and taken, as this request
    // carries it out. Params that may start one flow only give the same ID
    // again, so a second flow with them ends here
    const flowRepository =
      getRepository<PaymentFlow<PaymentFlowParamsV2>>(PaymentFlow);
    const flowId = flowProvider.getPaymentFlowId(params);
    try {
      await flowRepository.insert({
        id: flowId,
        paymentFlowId: '',
        form,
        params,
        processing: true,
      });
    } catch (err) {
      throw isDuplicateIndex(err, 'id')
        ? new PaymentFailedError(TOKEN_USED_SUBCODE)
        : err;
    }

    const flowSetup = await flowProvider.setupPaymentFlow(form, params, flowId);

    if (flowSetup.status === 'redirect') {
      // The flow is let go, for completePaymentFlow to take
      await flowRepository.update(flowId, {
        paymentFlowId: flowSetup.id,
        processing: false,
      });
      return { status: 'redirect', redirectUrl: flowSetup.redirectUrl };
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

    if (flowSetup.clientSecret && flowSetup.subscription) {
      // cancelAbandonedContributions finds the flow by the subscription it
      // started, which waits for the member
      await flowRepository.update(flowId, {
        paymentFlowId: flowSetup.subscription.id,
      });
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

    const flowProvider = await this.getFlowProvider(contact, params.method);
    const completedFlow = await flowProvider.completePaymentFlow(flow);

    if (
      !(await PaymentService.canProcessPaymentFlow(
        contact,
        form,
        params.method
      ))
    ) {
      await this.discardUnusedPaymentFlow(
        contact,
        form,
        params.method,
        flowProvider,
        completedFlow
      );
      throw new CantUpdateContributionError();
    }

    const result = await this.processPaymentFlow(
      contact,
      form,
      params.method,
      flowProvider,
      completedFlow
    );
    return { status: 'done', ...(result && { result }) };
  }

  /**
   * Carry out a payment flow whose new payment method the member
   * authenticated after the request that started it was answered. It is
   * carried out as that request would have done, once: the first call takes
   * the flow. A contribution that a subscription no longer pays for keeps its
   * amount and only gets the payment method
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

    // The contribution can have changed while the member was away
    let form = flow.form;
    if (
      form.action === 'start-contribution' &&
      !(
        PaymentService.isCollecting(
          contact,
          await PaymentService.getContribution(contact)
        ) && (await PaymentService.canProcessPaymentFlow(contact, form, method))
      )
    ) {
      log.info(
        `No subscription pays for contact ${contact.id} any more, dropping the change to their contribution`,
        { form }
      );
      form = { action: 'update-payment-method' };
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
   * Cancel the contributions whose start a member never authenticated and
   * that their provider doesn't expire itself, and tell the contacts. The
   * membership a contact already had is left as it is
   *
   * @param before When a start must have been made to count as abandoned
   */
  async cancelAbandonedContributions(before: Date): Promise<void> {
    const flows = await getRepository<
      PaymentFlow<PaymentFlowParams | PaymentFlowParamsV2>
    >(PaymentFlow).findBy({ date: LessThan(before) });

    for (const flow of flows) {
      // Only a flow that waits for authentication points at a subscription
      if (!isPaymentFlowParamsV2(flow.params) || !flow.paymentFlowId) continue;
      const contact = await PaymentService.getContactBySubscription(
        flow.paymentFlowId
      );
      if (!contact) continue;

      const flowProvider = await this.getFlowProvider(
        contact,
        flow.params.method
      );
      if (await flowProvider.cancelAbandonedContribution()) {
        log.info('Cancelled abandoned contribution for contact ' + contact.id);
        await EmailService.sendTemplateToContact(
          'contribution-didnt-start',
          contact
        );
      }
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
   * again if that fails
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
      await this.discardUnusedPaymentFlow(
        contact,
        form,
        method,
        flowProvider,
        completedFlow
      );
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
