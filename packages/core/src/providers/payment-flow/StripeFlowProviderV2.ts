import { PaymentFlowParamsV2 } from '@beabee/beabee-common';

import { add } from 'date-fns/add';
import Stripe from 'stripe';

import config from '#config/config';
import { getRepository } from '#database';
import {
  BadRequestError,
  PaymentFailedError,
  TOKEN_USED_SUBCODE,
} from '#errors/index';
import {
  createCustomer,
  createSubscriptionWithToken,
  deleteSubscription,
  detachPaymentMethod,
  paymentMethodToStripeType,
  setupPaymentMethodWithToken,
  stripe,
} from '#lib/stripe';
import { log as mainLogger } from '#logging';
import { ContactPaymentAccount } from '#models/index';
import {
  CompletedPaymentFlowV2,
  PaymentFlowForm,
  PaymentFlowSetupV2,
  UpdateContributionResult,
} from '#type/index';
import {
  calcRenewalDate,
  getTokenFlowId,
  isPaymentFlowParamsV2Stripe,
} from '#utils/payment';
import { getConfirmationTokenMismatch } from '#utils/stripe';

import { PaymentFlowProviderV2 } from './PaymentFlowProviderV2.js';

const log = mainLogger.child({ app: 'stripe-payment-flow-provider-v2' });

/**
 * Convert a billing address to the address of a customer
 *
 * @param address The billing address of a payment method
 * @returns The customer's address, null to clear it
 */
function toCustomerAddress(
  address: Stripe.Address | null | undefined
): Stripe.AddressParam | null {
  return address
    ? {
        line1: address.line1 || '',
        ...(address.city && { city: address.city }),
        ...(address.country && { country: address.country }),
        ...(address.line2 && { line2: address.line2 }),
        ...(address.postal_code && { postal_code: address.postal_code }),
        ...(address.state && { state: address.state }),
      }
    : null;
}

/**
 * Get what a payment flow runs on from the intent its token confirmed
 *
 * @param customerId The Stripe customer ID
 * @param intent The confirmed intent
 * @returns The customer and the payment method, with the client secret if
 * the member still has to authenticate
 */
function toCompletedFlow(
  customerId: string,
  intent: Stripe.PaymentIntent | Stripe.SetupIntent
): CompletedPaymentFlowV2 {
  const paymentMethod = intent.payment_method;
  return {
    customerId,
    mandateId:
      typeof paymentMethod === 'string'
        ? paymentMethod
        : paymentMethod?.id || null,
    ...(intent.status === 'requires_action' &&
      intent.client_secret && { clientSecret: intent.client_secret }),
  };
}

/**
 * Starts contributions and replaces payment methods at Stripe with the
 * confirmation token the member's browser created
 */
export class StripeFlowProviderV2 extends PaymentFlowProviderV2 {
  /**
   * Check that the confirmation token of a payment flow fits it and hasn't
   * been used
   * @param form - What the payment is for
   * @param params - The Stripe params
   */
  async checkPaymentFlow(
    form: PaymentFlowForm,
    params: PaymentFlowParamsV2
  ): Promise<void> {
    if (
      !isPaymentFlowParamsV2Stripe(params) ||
      form.action === 'create-one-time-payment'
    ) {
      throw new Error('Stripe cannot start this payment flow');
    }

    let token: Stripe.ConfirmationToken;
    try {
      token = await stripe.confirmationTokens.retrieve(params.token);
    } catch (err) {
      if (err instanceof Stripe.errors.StripeInvalidRequestError) {
        throw new BadRequestError('The token is unknown');
      } else {
        throw err;
      }
    }

    // These flows all keep the payment method for later charges
    const mismatch = getConfirmationTokenMismatch(
      token,
      paymentMethodToStripeType(params.method),
      true,
      [new URL(config.audience).origin, ...config.trustedOrigins]
    );
    if (mismatch) {
      throw new BadRequestError(mismatch);
    }
    if (token.payment_intent || token.setup_intent) {
      throw new PaymentFailedError(TOKEN_USED_SUBCODE);
    }
  }

  /**
   * A token starts one flow only, so the flow's ID comes from the token
   * @param params - The Stripe params
   * @returns The ID, in the form of a UUID
   */
  getPaymentFlowId(params: PaymentFlowParamsV2): string {
    return isPaymentFlowParamsV2Stripe(params)
      ? getTokenFlowId(params.token)
      : super.getPaymentFlowId(params);
  }

  /**
   * Set up a payment flow with the confirmation token the member's browser
   * created. A contribution gets a new subscription that the token pays for.
   * If a subscription already pays for the membership, or there is no
   * contribution to start, the token only sets up a new payment method
   * @param form - What the payment is for
   * @param params - The Stripe params
   * @param flowId - The ID of the payment flow
   * @returns The customer, the payment method and the new subscription
   */
  async setupPaymentFlow(
    form: PaymentFlowForm,
    params: PaymentFlowParamsV2,
    flowId: string
  ): Promise<PaymentFlowSetupV2> {
    if (
      !isPaymentFlowParamsV2Stripe(params) ||
      form.action === 'create-one-time-payment'
    ) {
      throw new Error('Stripe cannot start this payment flow');
    }

    const { account, contribution } = this.provider;
    const token = await stripe.confirmationTokens.retrieve(params.token);

    // The customer is stored at once, so that the events of the first
    // payment find the contact
    if (!account.customerId) {
      account.customerId = await createCustomer(this.contact, params.vatNumber);
      await getRepository(ContactPaymentAccount).save({
        contactId: this.contact.id,
        provider: account.provider,
        customerId: account.customerId,
      });
    }
    const customerId = account.customerId;

    await stripe.customers.update(customerId, {
      address: toCustomerAddress(
        token.payment_method_preview?.billing_details.address
      ),
    });

    const isIncomplete = await this.hasIncompleteSubscription();
    const isCollecting =
      !!contribution.subscriptionId &&
      !!this.contact.membership?.isActive &&
      !isIncomplete;

    try {
      if (form.action === 'start-contribution' && !isCollecting) {
        const { subscription, intent } = await createSubscriptionWithToken(
          customerId,
          { ...form, prorate: false },
          params.method,
          params.token,
          // The membership an incomplete subscription granted was never paid
          // for, so its replacement charges straight away
          isIncomplete ? undefined : calcRenewalDate(this.contact, contribution)
        );
        return {
          status: 'complete',
          ...toCompletedFlow(customerId, intent),
          subscription: {
            id: subscription.id,
            periodEnd: new Date(subscription.current_period_end * 1000),
          },
        };
      }

      const setupIntent = await setupPaymentMethodWithToken(
        customerId,
        params.method,
        params.token,
        flowId
      );
      return {
        status: 'complete',
        ...toCompletedFlow(customerId, setupIntent),
      };
    } catch (err) {
      if (err instanceof Stripe.errors.StripeCardError) {
        throw new PaymentFailedError(
          err.decline_code || err.code || 'generic_decline'
        );
      } else {
        throw err;
      }
    }
  }

  /**
   * Carry out a payment flow: take over the subscription or the payment
   * method Stripe has for it
   * @param form - What the payment is for
   * @param completedFlow - The customer, the payment method and the new
   * subscription
   * @returns The contribution it started
   */
  async processPaymentFlow(
    form: PaymentFlowForm,
    completedFlow: CompletedPaymentFlowV2
  ): Promise<UpdateContributionResult | undefined> {
    const { account, contribution } = this.provider;

    if (form.action === 'start-contribution' && completedFlow.subscription) {
      const previous = {
        subscriptionId: contribution.subscriptionId,
        mandateId: account.mandateId,
      };

      contribution.subscriptionId = completedFlow.subscription.id;
      contribution.payFee = form.payFee;
      contribution.nextAmount = null;
      account.mandateId = completedFlow.mandateId;
      await this.provider.save();

      // The previous subscription is only cancelled now that its ID is
      // forgotten: the event for it would otherwise end the contribution
      if (previous.subscriptionId) {
        await deleteSubscription(previous.subscriptionId);
      }
      if (
        previous.mandateId &&
        previous.mandateId !== completedFlow.mandateId
      ) {
        await detachPaymentMethod(previous.mandateId);
      }

      return {
        form: { ...form, prorate: false },
        startNow: true,
        expiryDate: add(
          completedFlow.subscription.periodEnd,
          config.gracePeriod
        ),
      };
    }

    if (completedFlow.mandateId) {
      await this.replacePaymentMethod(completedFlow.mandateId);
      if (form.action === 'start-contribution') {
        return await this.provider.processUpdateContribution({
          ...form,
          prorate: false,
        });
      }
    }
  }

  /**
   * Remove the subscription and the payment method of a flow that was set up
   * but not carried out
   * @param completedFlow - What the flow was going to run on
   */
  async discardPaymentFlow(
    completedFlow: CompletedPaymentFlowV2
  ): Promise<void> {
    if (completedFlow.subscription) {
      await deleteSubscription(completedFlow.subscription.id);
    }
    if (completedFlow.mandateId) {
      await detachPaymentMethod(completedFlow.mandateId);
    }
  }

  /**
   * Make a payment method the one the contact pays with. The subscription
   * charges it from now on and the previous one is removed
   *
   * @param paymentMethodId The ID of a payment method of the customer
   */
  async replacePaymentMethod(paymentMethodId: string): Promise<void> {
    const { account, contribution } = this.provider;
    const previousMethodId = account.mandateId;
    if (previousMethodId === paymentMethodId) {
      return;
    }

    log.info('Replace payment method with ' + paymentMethodId);
    if (contribution.subscriptionId) {
      await stripe.subscriptions.update(contribution.subscriptionId, {
        default_payment_method: paymentMethodId,
      });
    }

    account.mandateId = paymentMethodId;
    await this.provider.save();

    if (previousMethodId) {
      await detachPaymentMethod(previousMethodId);
    }
  }

  /**
   * Cancel a subscription that started without a first payment and whose
   * payment method the member never authenticated. Stripe keeps such a
   * subscription active, while it expires one with an unpaid first invoice
   * itself
   * @returns Whether the subscription was cancelled
   */
  async cancelAbandonedContribution(): Promise<boolean> {
    const { account, contribution } = this.provider;
    const subscriptionId = contribution.subscriptionId;
    if (!subscriptionId) {
      return false;
    }

    const subscription = await stripe.subscriptions.retrieve(subscriptionId);
    const setupIntent = subscription.pending_setup_intent;
    if (!setupIntent || subscription.default_payment_method) {
      return false;
    }

    log.info(`Cancel subscription ${subscriptionId}, it was never set up`);
    // The subscription is forgotten first: the event for its cancellation
    // would otherwise end the contribution. The payment method was never
    // attached to the customer
    contribution.subscriptionId = null;
    account.mandateId = null;
    await this.provider.save();

    await deleteSubscription(subscriptionId);
    await stripe.setupIntents.cancel(
      typeof setupIntent === 'string' ? setupIntent : setupIntent.id
    );
    return true;
  }

  /**
   * Whether the subscription that grants the membership still waits for its
   * first payment
   */
  private async hasIncompleteSubscription(): Promise<boolean> {
    const { subscriptionId } = this.provider.contribution;
    return (
      !!subscriptionId &&
      !!this.contact.membership?.isActive &&
      (await stripe.subscriptions.retrieve(subscriptionId)).status ===
        'incomplete'
    );
  }
}
