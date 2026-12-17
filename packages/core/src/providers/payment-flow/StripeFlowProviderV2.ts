import {
  PaymentFlowParamsV2,
  PaymentMethod,
  paymentMethodToStripeType,
} from '@beabee/beabee-common';

import { add } from 'date-fns/add';
import { subHours } from 'date-fns/subHours';
import Stripe from 'stripe';

import config from '#config/config';
import { getRepository } from '#database';
import {
  BadRequestError,
  PaymentFailedError,
  TOKEN_EXPIRED_SUBCODE,
  TOKEN_USED_SUBCODE,
} from '#errors/index';
import {
  chargeOneTimePaymentWithToken,
  createCustomer,
  createSubscriptionWithToken,
  deleteSubscription,
  detachPaymentMethod,
  setupPaymentMethodWithToken,
  stripe,
  voidUnauthenticatedOneTimePayment,
} from '#lib/stripe';
import { log as mainLogger } from '#logging';
import { ContactPaymentAccount, PaymentFlow } from '#models/index';
import {
  CompletedPaymentFlowData,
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

/** The Stripe payment methods a confirmation token can't pay with yet */
const unimplementedMethods: PaymentMethod[] = [
  PaymentMethod.StripeBACS,
  PaymentMethod.StripeIdeal,
];

/**
 * Whether the confirmation token of a flow that was stored for later can
 * have expired. Stripe lets a token expire twelve hours after the browser
 * created it, which is shortly before the flow is stored
 *
 * @param storedAt When the flow was stored
 */
function isTokenExpired(storedAt: Date): boolean {
  return storedAt < subHours(new Date(), 11);
}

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
 * Stripe still waits for the member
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
 * Starts contributions, takes one-time payments and replaces payment methods
 * at Stripe with the confirmation token the member's browser created
 */
export class StripeFlowProviderV2 extends PaymentFlowProviderV2 {
  /**
   * Check that a confirmation token can pay with the payment method, and
   * that the token of the payment flow fits it and hasn't been used or expired
   * @param form - What the payment is for
   * @param params - The Stripe params
   * @param storedAt - When the flow was stored, for one that is started
   * later
   */
  static async checkPaymentFlow(
    form: PaymentFlowForm,
    params: PaymentFlowParamsV2,
    storedAt?: Date
  ): Promise<void> {
    await super.checkPaymentFlow(form, params, storedAt);

    if (!isPaymentFlowParamsV2Stripe(params)) {
      throw new Error('Stripe cannot start this payment flow');
    }
    if (unimplementedMethods.includes(params.method)) {
      throw new BadRequestError(
        `The payment method ${params.method} is not implemented for this payment flow`
      );
    }
    if (storedAt && isTokenExpired(storedAt)) {
      throw new PaymentFailedError(TOKEN_EXPIRED_SUBCODE);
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

    // Only a one-time payment doesn't keep the payment method for later
    // charges
    const mismatch = getConfirmationTokenMismatch(
      token,
      paymentMethodToStripeType(params.method),
      form.action !== 'create-one-time-payment',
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
  static getPaymentFlowId(params: PaymentFlowParamsV2): string {
    return isPaymentFlowParamsV2Stripe(params)
      ? getTokenFlowId(params.token)
      : super.getPaymentFlowId(params);
  }

  /**
   * Get the VAT number the flow was stored with and the billing address of
   * its confirmation token
   * @param flow - The stored flow
   * @returns The details, without an address if the token has expired
   */
  static async getContactData(
    flow: PaymentFlow<PaymentFlowParamsV2>
  ): Promise<Partial<CompletedPaymentFlowData>> {
    const { params } = flow;
    if (!isPaymentFlowParamsV2Stripe(params)) {
      return {};
    }

    const address = isTokenExpired(flow.date)
      ? undefined
      : (await stripe.confirmationTokens.retrieve(params.token))
          .payment_method_preview?.billing_details.address;
    return {
      ...(params.vatNumber && { vatNumber: params.vatNumber }),
      ...(address && {
        billingAddress: {
          line1: address.line1 || '',
          line2: address.line2 || undefined,
          city: address.city || '',
          postcode: address.postal_code || '',
        },
      }),
    };
  }

  /**
   * Set up a payment flow with the confirmation token the member's browser
   * created. A contribution gets a new subscription that the token pays for.
   * If the membership is already paid for, by a subscription or up to a later
   * date, or there is no contribution to start, the token only sets up a new
   * payment method. A one-time payment is taken with the token, which saves
   * nothing
   * @param form - What the payment is for
   * @param params - The Stripe params
   * @param flowId - The ID of the payment flow
   * @returns The customer, with the payment method and the new subscription
   * or with the one-time payment
   */
  async setupPaymentFlow(
    form: PaymentFlowForm,
    params: PaymentFlowParamsV2,
    flowId: string
  ): Promise<PaymentFlowSetupV2> {
    if (!isPaymentFlowParamsV2Stripe(params)) {
      throw new Error('Stripe cannot start this payment flow');
    }

    const { account, contribution } = this.provider;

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

    const isCollecting =
      !!contribution.subscriptionId && !!this.contact.membership?.isActive;
    const renewalDate = calcRenewalDate(this.contact, contribution);
    // The membership an incomplete subscription granted was never paid for,
    // so its replacement charges straight away
    const isPaidFor =
      !(await this.hasIncompleteSubscription()) &&
      (isCollecting || (!!renewalDate && renewalDate > new Date()));

    try {
      if (form.action === 'create-one-time-payment') {
        const { invoiceId, intent } = await chargeOneTimePaymentWithToken(
          customerId,
          form,
          params.method,
          params.token
        );
        // The payment method is only named by the payment, never kept
        return {
          status: 'complete',
          ...toCompletedFlow(customerId, intent),
          mandateId: null,
          paymentId: invoiceId,
        };
      }

      if (form.action === 'start-contribution' && !isPaidFor) {
        const { subscription, intent } = await createSubscriptionWithToken(
          customerId,
          { ...form, prorate: false },
          params.method,
          params.token,
          flowId
        );
        return {
          status: 'complete',
          ...toCompletedFlow(customerId, intent),
          subscription: {
            id: subscription.id,
            periodEnd: new Date(subscription.current_period_end * 1000),
            isPaid: intent.status === 'succeeded',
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
      await this.copyBillingAddress(completedFlow);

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
      const result =
        form.action === 'start-contribution'
          ? await this.provider.processUpdateContribution({
              ...form,
              prorate: false,
            })
          : undefined;
      await this.copyBillingAddress(completedFlow);
      return result;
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
   * Cancel a one-time payment the member never authenticated. Stripe keeps
   * its invoice open, and a late authentication would still pay it
   * @param paymentId - The ID of the payment's invoice
   * @returns Whether the payment was cancelled
   */
  async cancelAbandonedPayment(paymentId: string): Promise<boolean> {
    return await voidUnauthenticatedOneTimePayment(paymentId);
  }

  /**
   * Give the customer the billing address of the payment method a flow has
   * made the one the contact pays with
   * @param completedFlow - The customer and the payment method
   */
  private async copyBillingAddress(
    completedFlow: CompletedPaymentFlowV2
  ): Promise<void> {
    if (completedFlow.customerId && completedFlow.mandateId) {
      const paymentMethod = await stripe.paymentMethods.retrieve(
        completedFlow.mandateId
      );
      await stripe.customers.update(completedFlow.customerId, {
        address: toCustomerAddress(paymentMethod.billing_details.address),
      });
    }
  }

  /**
   * Whether the subscription that grants the membership is one at Stripe
   * that still waits for its first payment
   */
  private async hasIncompleteSubscription(): Promise<boolean> {
    const { provider, subscriptionId } = this.provider.contribution;
    return (
      provider === this.provider.account.provider &&
      !!subscriptionId &&
      !!this.contact.membership?.isActive &&
      (await stripe.subscriptions.retrieve(subscriptionId)).status ===
        'incomplete'
    );
  }
}
