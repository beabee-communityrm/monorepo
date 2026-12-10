import {
  ApiHealthStatus,
  ContactContributionData,
  ContributionType,
  PaymentFlowParamsStripe,
  PaymentInput,
  PaymentSource,
} from '@beabee/beabee-common';

import { add } from 'date-fns/add';
import Stripe from 'stripe';

import config from '#config/config';
import { getRepository } from '#database';
import {
  BadRequestError,
  NoPaymentMethodError,
  PaymentFailedError,
  TOKEN_USED_SUBCODE,
} from '#errors/index';
import {
  chargeOneTimePayment,
  chargeOneTimePaymentWithToken,
  createCustomer,
  createSubscription,
  createSubscriptionWithToken,
  deleteSubscription,
  detachPaymentMethod,
  ensureCustomerAndAttachPayment,
  getFailedFirstPaymentCode,
  getRequiresActionClientSecret,
  manadateToSource,
  paymentMethodToStripeType,
  setupPaymentMethodWithToken,
  stripe,
  updateSubscription,
  voidUnauthenticatedOneTimePayment,
} from '#lib/stripe';
import { log as mainLogger } from '#logging';
import { Contact, ContactPaymentAccount } from '#models/index';
import optionsService from '#services/OptionsService';
import {
  CompletedPaymentFlow,
  PaymentFlowForm,
  PaymentFlowFormCreateOneTimePayment,
  PaymentReady,
  PaymentStart,
  UpdateContributionForm,
  UpdateContributionResult,
} from '#type/index';
import { calcRenewalDate, getChargeableAmount } from '#utils/payment';
import { getConfirmationTokenMismatch } from '#utils/stripe';

import { PaymentProvider } from './PaymentProvider.js';

const log = mainLogger.child({ app: 'stripe-payment-provider' });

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
 * Get what a payment runs on from the intent its token confirmed
 *
 * @param customerId The Stripe customer ID
 * @param intent The confirmed intent
 * @returns The customer and the payment method, with the client secret if
 * the member still has to authenticate
 */
function toPaymentReady(
  customerId: string,
  intent: Stripe.PaymentIntent | Stripe.SetupIntent
): PaymentReady {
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

export class StripeProvider extends PaymentProvider {
  /**
   * Check if the payment flow can be processed. With Stripe this is always
   * possible as it handles all the necessary steps internally.
   * @returns Whether the payment flow can be processed
   */
  async canProcessPaymentFlow(): Promise<boolean> {
    return true;
  }

  async processPaymentFlow(
    flow: CompletedPaymentFlow<PaymentFlowParamsStripe>
  ): Promise<UpdateContributionResult | undefined> {
    if (flow.form.action === 'create-one-time-payment') {
      await this.createOneTimePayment({ ...flow, form: flow.form });
    } else {
      await this.updatePaymentMethod(flow);
      if (flow.form.action === 'start-contribution') {
        return await this.processUpdateContribution({
          ...flow.form,
          prorate: false,
        });
      }
    }
  }

  /**
   * Check that the confirmation token of a payment fits it and hasn't been
   * used
   * @param form - What the payment is for
   * @param payment - The Stripe payment object
   */
  async checkPayment(
    form: PaymentFlowForm,
    payment: PaymentInput
  ): Promise<void> {
    if (!('token' in payment)) {
      throw new Error('Stripe cannot start this payment with a payment object');
    }

    let token: Stripe.ConfirmationToken;
    try {
      token = await stripe.confirmationTokens.retrieve(payment.token);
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
      paymentMethodToStripeType(payment.method),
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
   * Start a payment with the confirmation token the member's browser created.
   * A contribution gets a new subscription that the token pays for. If a
   * subscription already pays for the membership, or there is no
   * contribution to start, the token only sets up a new payment method. A
   * one-time payment is taken with the token, which saves nothing
   * @param form - What the payment is for
   * @param payment - The Stripe payment object
   * @param flowId - The ID of the payment flow
   * @returns The customer, with the payment method and the new subscription
   * or with the one-time payment
   */
  async startPayment(
    form: PaymentFlowForm,
    payment: PaymentInput,
    flowId: string
  ): Promise<PaymentStart> {
    if (!('token' in payment)) {
      throw new Error('Stripe cannot start this payment with a payment object');
    }

    const token = await stripe.confirmationTokens.retrieve(payment.token);

    // The customer is stored at once, so that the events of the first
    // payment find the contact
    if (!this.account.customerId) {
      this.account.customerId = await createCustomer(
        this.contact,
        payment.vatNumber
      );
      await getRepository(ContactPaymentAccount).save({
        contactId: this.contact.id,
        provider: this.account.provider,
        customerId: this.account.customerId,
      });
    }
    const customerId = this.account.customerId;

    await stripe.customers.update(customerId, {
      address: toCustomerAddress(
        token.payment_method_preview?.billing_details.address
      ),
    });

    const isIncomplete = await this.hasIncompleteSubscription();
    const isCollecting =
      !!this.contribution.subscriptionId &&
      !!this.contact.membership?.isActive &&
      !isIncomplete;

    try {
      if (form.action === 'create-one-time-payment') {
        const { invoiceId, intent } = await chargeOneTimePaymentWithToken(
          customerId,
          form,
          payment.method,
          payment.token
        );
        // The payment method is only named by the payment, never kept
        return {
          status: 'ready',
          ...toPaymentReady(customerId, intent),
          mandateId: null,
          paymentId: invoiceId,
        };
      }

      if (form.action === 'start-contribution' && !isCollecting) {
        const { subscription, intent } = await createSubscriptionWithToken(
          customerId,
          { ...form, prorate: false },
          payment.method,
          payment.token,
          // The membership an incomplete subscription granted was never paid
          // for, so its replacement charges straight away
          isIncomplete
            ? undefined
            : calcRenewalDate(this.contact, this.contribution)
        );
        return {
          status: 'ready',
          ...toPaymentReady(customerId, intent),
          subscription: {
            id: subscription.id,
            periodEnd: new Date(subscription.current_period_end * 1000),
          },
        };
      }

      const setupIntent = await setupPaymentMethodWithToken(
        customerId,
        payment.method,
        payment.token,
        flowId
      );
      return { status: 'ready', ...toPaymentReady(customerId, setupIntent) };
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
   * Carry out a payment that was started with a confirmation token: take
   * over the subscription or the payment method Stripe has for it
   * @param form - What the payment is for
   * @param ready - The customer, the payment method and the new subscription
   * @returns The contribution it started
   */
  async processPayment(
    form: PaymentFlowForm,
    ready: PaymentReady
  ): Promise<UpdateContributionResult | undefined> {
    if (form.action === 'start-contribution' && ready.subscription) {
      const previous = {
        subscriptionId: this.contribution.subscriptionId,
        mandateId: this.account.mandateId,
      };

      this.contribution.subscriptionId = ready.subscription.id;
      this.contribution.payFee = form.payFee;
      this.contribution.nextAmount = null;
      this.account.mandateId = ready.mandateId;
      await this.save();

      // The previous subscription is only cancelled now that its ID is
      // forgotten: the event for it would otherwise end the contribution
      if (previous.subscriptionId) {
        await deleteSubscription(previous.subscriptionId);
      }
      if (previous.mandateId && previous.mandateId !== ready.mandateId) {
        await detachPaymentMethod(previous.mandateId);
      }

      return {
        form: { ...form, prorate: false },
        startNow: true,
        expiryDate: add(ready.subscription.periodEnd, config.gracePeriod),
      };
    }

    if (ready.mandateId) {
      await this.replacePaymentMethod(ready.mandateId);
      if (form.action === 'start-contribution') {
        return await this.processUpdateContribution({
          ...form,
          prorate: false,
        });
      }
    }
  }

  /**
   * Remove the subscription and the payment method of a payment that was
   * started but not carried out
   * @param ready - What the payment was going to run on
   */
  async discardPayment(ready: PaymentReady): Promise<void> {
    if (ready.subscription) {
      await deleteSubscription(ready.subscription.id);
    }
    if (ready.mandateId) {
      await detachPaymentMethod(ready.mandateId);
    }
  }

  /**
   * Make a payment method the one the contact pays with. The subscription
   * charges it from now on and the previous one is removed
   *
   * @param paymentMethodId The ID of a payment method of the customer
   */
  async replacePaymentMethod(paymentMethodId: string): Promise<void> {
    const previous = this.account.mandateId;
    if (previous === paymentMethodId) {
      return;
    }

    log.info('Replace payment method with ' + paymentMethodId);
    if (this.contribution.subscriptionId) {
      await stripe.subscriptions.update(this.contribution.subscriptionId, {
        default_payment_method: paymentMethodId,
      });
    }

    this.account.mandateId = paymentMethodId;
    await this.save();

    if (previous) {
      await detachPaymentMethod(previous);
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
    const subscriptionId = this.contribution.subscriptionId;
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
    this.contribution.subscriptionId = null;
    this.account.mandateId = null;
    await this.save();

    await deleteSubscription(subscriptionId);
    await stripe.setupIntents.cancel(
      typeof setupIntent === 'string' ? setupIntent : setupIntent.id
    );
    return true;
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
   * Checks if a contribution can be changed. With Stripe this is always
   * possible as it handles all the necessary steps internally.
   * @param form - New contribution details
   * @returns Whether the contribution can be changed
   */
  async canUpdateContribution(form: UpdateContributionForm): Promise<boolean> {
    return (
      !!(this.account.customerId && this.account.mandateId) &&
      !this.changesAnnualToMonthly(form)
    );
  }

  /**
   * Update a contacts contribution. This will create or update the subscription
   * as needed.
   *
   * @param form The contribution form
   * @returns Information about the updated contribution
   */
  async processUpdateContribution(
    form: UpdateContributionForm
  ): Promise<UpdateContributionResult> {
    if (!this.account.customerId || !this.account.mandateId) {
      throw new NoPaymentMethodError();
    }

    // Manual contributors don't have a real subscription yet, create one on
    // their previous amount so Stripe can automatically handle any proration
    if (
      this.contact.membership?.isActive &&
      this.contribution.type === ContributionType.Manual
    ) {
      log.info('Creating new subscription for manual contributor');
      const newSubscription = await createSubscription(
        this.account.customerId,
        this.account.mandateId,
        {
          ...form,
          monthlyAmount: this.contribution.monthlyAmount || 0,
        },
        this.method,
        calcRenewalDate(this.contact, this.contribution)
      );
      // Set this for the updateOrCreateSubscription call below
      this.contribution.subscriptionId = newSubscription.id;
    }

    const { subscription, startNow } =
      await this.updateOrCreateSubscription(form);

    this.contribution.subscriptionId = subscription.id;
    this.contribution.payFee = form.payFee;
    this.contribution.nextAmount = startNow
      ? null
      : {
          chargeable: getChargeableAmount(form, this.method),
          monthly: form.monthlyAmount,
          // Stripe applies the new amount once the proration payment is
          // authenticated, the webhook handler then activates the next amount
          ...(subscription.pending_update && { pending: true }),
        };

    await this.save();

    // The caller offers the member the authentication once the update is
    // persisted. A new subscription starts the membership anyway, Stripe
    // expires it if the member never completes the payment
    const clientSecret = getRequiresActionClientSecret(subscription);

    return {
      form,
      startNow,
      expiryDate: add(
        new Date(subscription.current_period_end * 1000),
        config.gracePeriod
      ),
      ...(clientSecret && { clientSecret }),
    };
  }

  /**
   * Retrieves information about the contact's current payment source
   *
   * @returns Information about the current contribution payment source
   */
  async getContributionInfo(): Promise<Partial<ContactContributionData>> {
    let paymentSource: PaymentSource | undefined;
    try {
      paymentSource = this.account.mandateId
        ? await manadateToSource(this.account.mandateId)
        : undefined;
    } catch (err) {
      // 404s can happen on dev as we don't use real mandate IDs
      if (!(
        config.dev &&
        err instanceof Stripe.errors.StripeInvalidRequestError &&
        err.statusCode === 404
      )) {
        throw err;
      }
    }

    return { ...(paymentSource && { paymentSource }) };
  }

  /**
   * Cancels an active Stripe subscription and the payment method unless it
   * should be specifically kept for future use.
   *
   * @param keepMandate  Whether to keep payment mandate for future use
   */
  async cancelContribution(keepMandate: boolean): Promise<void> {
    if (this.account.mandateId && !keepMandate) {
      await stripe.paymentMethods.detach(this.account.mandateId);
      this.account.mandateId = null;
    }
    if (this.contribution.subscriptionId) {
      await deleteSubscription(this.contribution.subscriptionId);
      this.contribution.subscriptionId = null;
    }
    this.contribution.nextAmount = null;

    await this.save();
  }

  /**
   * Updates a contact's basic information in Stripe
   *
   * @param updates The contact updates
   */
  async updateContact(updates: Partial<Contact>): Promise<void> {
    if (
      (updates.email || updates.firstname || updates.lastname) &&
      this.account.customerId
    ) {
      log.info('Update contact');
      const updateData = {
        ...(updates.email && { email: updates.email }),
        ...((updates.firstname || updates.lastname) && {
          name: `${updates.firstname} ${updates.lastname}`,
        }),
      };
      await stripe.customers.update(this.account.customerId, updateData);

      // Some contact information is also stored on PaymentMethod.billing_details
      // Keep the name and email in sync
      log.info('Update billing details on payment methods');
      const paymentMethods = await stripe.customers.listPaymentMethods(
        this.account.customerId
      );
      for (const paymentMethod of paymentMethods.data) {
        // Stripe rejects any update to PayPal payment methods
        if (paymentMethod.type === 'paypal') continue;
        try {
          await stripe.paymentMethods.update(paymentMethod.id, {
            billing_details: updateData,
          });
        } catch (err) {
          log.error(
            `Failed to update billing details on payment method ${paymentMethod.id}`,
            err
          );
        }
      }
    }
  }

  /**
   * Permanently deletes customer data from Stripe. Stripe handles
   * cancelling any active subscriptions when the customer is deleted.
   */
  async permanentlyDeleteContact(): Promise<void> {
    if (this.account.customerId) {
      await stripe.customers.del(this.account.customerId);
    }
  }

  /**
   * Update the payment method to the one provided in the completed flow.
   * This will also create a Stripe customer if one doesn't exist and detach
   * any existing payment methods. The customer object will be created or updated
   * with information from the completed flow (e.g. name etc.)
   *
   * @param flow The completed payment flow
   */
  private async updatePaymentMethod(
    flow: CompletedPaymentFlow<PaymentFlowParamsStripe>
  ): Promise<void> {
    const paymentMethod = await stripe.paymentMethods.retrieve(flow.mandateId);

    this.account.customerId = await ensureCustomerAndAttachPayment(
      this.contact,
      this.account.customerId,
      flow.mandateId,
      flow.params.vatNumber
    );

    log.info('Update customer details for ' + this.account.customerId);
    await stripe.customers.update(this.account.customerId, {
      invoice_settings: {
        default_payment_method: flow.mandateId,
      },
      address: toCustomerAddress(paymentMethod.billing_details.address),
    });

    // A subscription with a payment method of its own would keep charging it
    if (this.contribution.subscriptionId) {
      await stripe.subscriptions.update(this.contribution.subscriptionId, {
        default_payment_method: flow.mandateId,
      });
    }

    if (this.account.mandateId) {
      log.info('Detach old payment method ' + this.account.mandateId);
      await stripe.paymentMethods.detach(this.account.mandateId);
    }

    this.account.mandateId = flow.mandateId;

    await this.save();
  }

  /**
   * Create a one-time payment using the payment method from the completed flow
   *
   * @param flow The completed payment flow
   * @param form The payment form
   */
  private async createOneTimePayment(
    flow: CompletedPaymentFlow<
      PaymentFlowParamsStripe,
      PaymentFlowFormCreateOneTimePayment
    >
  ): Promise<void> {
    log.info('Create one-time payment of amount ' + flow.form.amount);

    this.account.customerId = await ensureCustomerAndAttachPayment(
      this.contact,
      this.account.customerId,
      flow.mandateId,
      flow.params.vatNumber
    );
    await this.save();

    try {
      await chargeOneTimePayment(
        this.account.customerId,
        flow.mandateId,
        flow.form,
        flow.params.paymentMethod
      );
    } catch (err) {
      if (err instanceof Stripe.errors.StripeCardError) {
        throw new PaymentFailedError(err.decline_code);
      } else {
        throw err;
      }
    }
  }

  /**
   * Update or create a Stripe subscription object. If the contact has an active
   * subscription but inactive membership, or a subscription whose first payment
   * never completed, the existing subscription will be cancelled and a new one
   * created.
   *
   * @param form The contribution form
   * @returns Information about the updated subscription
   */
  private async updateOrCreateSubscription(
    form: UpdateContributionForm
  ): Promise<Awaited<ReturnType<typeof updateSubscription>>> {
    // Stripe rejects amount or period changes on an incomplete subscription
    const isIncomplete = await this.hasIncompleteSubscription();

    if (
      this.contribution.subscriptionId &&
      this.contact.membership?.isActive &&
      !isIncomplete
    ) {
      log.info('Update subscription ' + this.contribution.subscriptionId);
      try {
        return await updateSubscription(
          this.contribution.subscriptionId,
          form,
          this.method
        );
      } catch (err) {
        if (err instanceof Stripe.errors.StripeCardError) {
          throw new PaymentFailedError(err.decline_code);
        } else {
          throw err;
        }
      }
    } else {
      // Cancel any existing (failing) subscriptions
      await this.cancelContribution(true);

      log.info('Create subscription');
      const subscription = await createSubscription(
        // The customer and mandate are asserted in processUpdateContribution
        this.account.customerId!,
        this.account.mandateId!,
        form,
        this.method,
        // The membership an incomplete subscription granted was never paid
        // for, so its replacement charges straight away
        isIncomplete
          ? undefined
          : calcRenewalDate(this.contact, this.contribution)
      );

      // A declined first payment would leave an incomplete subscription that
      // grants membership until Stripe expires it
      const failedCode = getFailedFirstPaymentCode(subscription);
      if (failedCode) {
        log.info(`First payment failed for ${subscription.id}, cancelling`);
        await deleteSubscription(subscription.id);
        throw new PaymentFailedError(failedCode);
      }

      return { subscription, startNow: true };
    }
  }

  /**
   * Whether the subscription that grants the membership still waits for its
   * first payment
   */
  private async hasIncompleteSubscription(): Promise<boolean> {
    return (
      !!this.contribution.subscriptionId &&
      !!this.contact.membership?.isActive &&
      (await stripe.subscriptions.retrieve(this.contribution.subscriptionId))
        .status === 'incomplete'
    );
  }

  static async fetchInvoiceUrl(paymentId: string): Promise<string | null> {
    const invoice = await stripe.invoices.retrieve(paymentId);
    return invoice.invoice_pdf || null;
  }

  /**
   * Check the health of the Stripe integration by verifying that the
   * configured membership product still exists and the webhook endpoint we
   * rely on is registered.
   * @returns DISABLED if Stripe isn't configured, HEALTHY if the product and
   * webhook are present, UNHEALTHY otherwise
   */
  static async getHealthStatus(): Promise<ApiHealthStatus> {
    if (!config.stripe.secretKey) {
      return ApiHealthStatus.DISABLED;
    }

    try {
      // Check the configured membership product still exists in Stripe
      const productId = optionsService.getText('stripe-membership-product-id');
      if (!productId) {
        log.warning(
          'Stripe health check failed: no membership product configured'
        );
        return ApiHealthStatus.UNHEALTHY;
      }
      // Throws if the product no longer exists in Stripe; we only care that
      // the lookup succeeds, not about the returned product
      await stripe.products.retrieve(productId);

      // Check the webhook endpoint we rely on is registered
      const webhookUrl = `${config.webhookUrl}/webhook/stripe`;
      const { data: webhookEndpoints } = await stripe.webhookEndpoints.list();
      const webhook = webhookEndpoints.find(
        (endpoint) => endpoint.url === webhookUrl
      );
      if (!webhook) {
        log.warning(
          `Stripe health check failed: no webhook found for ${webhookUrl}`
        );
        return ApiHealthStatus.UNHEALTHY;
      }

      // Check the webhook is on the expected API version
      if (webhook.api_version !== config.stripe.version) {
        log.warning(
          `Stripe health check failed: webhook API version mismatch, expected ${config.stripe.version}, got ${webhook.api_version}`
        );
        return ApiHealthStatus.UNHEALTHY;
      }

      return ApiHealthStatus.HEALTHY;
    } catch (err) {
      log.error('Stripe health check failed', err);
      return ApiHealthStatus.UNHEALTHY;
    }
  }
}

/** @deprecated Use stripeProvider instead */
export default StripeProvider;
