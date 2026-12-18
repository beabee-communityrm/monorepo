import {
  ApiHealthStatus,
  ContactContributionData,
  ContributionType,
  PaymentFlowParamsStripe,
  PaymentSource,
} from '@beabee/beabee-common';

import { add } from 'date-fns/add';
import Stripe from 'stripe';

import config from '#config/config';
import { NoPaymentMethodError, PaymentFailedError } from '#errors/index';
import {
  chargeOneTimePayment,
  createSubscription,
  deleteSubscription,
  detachPaymentMethod,
  ensureCustomerAndAttachPayment,
  getFailedFirstPaymentCode,
  getRequiresActionClientSecret,
  manadateToSource,
  stripe,
  updateSubscription,
} from '#lib/stripe';
import { log as mainLogger } from '#logging';
import { Contact } from '#models/index';
import optionsService from '#services/OptionsService';
import {
  CompletedPaymentFlow,
  PaymentFlowForm,
  PaymentFlowFormCreateOneTimePayment,
  UpdateContributionForm,
  UpdateContributionResult,
} from '#type/index';
import { calcRenewalDate, getChargeableAmount } from '#utils/payment';

import { PaymentProvider } from './PaymentProvider.js';

const log = mainLogger.child({ app: 'stripe-payment-provider' });

export class StripeProvider extends PaymentProvider {
  /**
   * Check if the payment flow can be processed. A payment method that still
   * waits for the member can't be replaced, the contribution it was to pay
   * for has to be started again or cancelled
   * @param form - What the payment is for
   * @returns Whether the payment flow can be processed
   */
  async canProcessPaymentFlow(form: PaymentFlowForm): Promise<boolean> {
    return (
      form.action !== 'update-payment-method' ||
      !(await this.awaitsMemberAction())
    );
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
   * Checks if a contribution can be changed. Stripe handles all the necessary
   * steps internally, but needs a payment method it can charge
   * @param form - New contribution details
   * @returns Whether the contribution can be changed
   */
  async canUpdateContribution(form: UpdateContributionForm): Promise<boolean> {
    return (
      !!(this.account.customerId && this.account.mandateId) &&
      !this.changesAnnualToMonthly(form) &&
      !(await this.awaitsMemberAction())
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
      // A payment method that still waits for the member isn't attached
      await detachPaymentMethod(this.account.mandateId);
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
      // Deleting a customer twice fails the same way an unknown ID does, so
      // one that Stripe reports as deleted is left alone
      const customer = await stripe.customers.retrieve(this.account.customerId);
      if (!customer.deleted) {
        await stripe.customers.del(this.account.customerId);
      }
    }
  }

  /**
   * Whether Stripe still waits for the member before the payment method can
   * be charged, e.g. for the authentication of a card. It is not the
   * customer's until then, and Stripe charges nothing to it
   */
  private async awaitsMemberAction(): Promise<boolean> {
    return (
      !!this.account.mandateId &&
      !(await stripe.paymentMethods.retrieve(this.account.mandateId)).customer
    );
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
    const address = paymentMethod.billing_details.address;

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
      address: address
        ? {
            line1: address.line1 || '',
            ...(address.city && { city: address.city }),
            ...(address.country && { country: address.country }),
            ...(address.line2 && { line2: address.line2 }),
            ...(address.postal_code && { postal_code: address.postal_code }),
            ...(address.state && { state: address.state }),
          }
        : null,
    });

    // A subscription with a payment method of its own would keep charging it
    if (this.contribution.subscriptionId) {
      await stripe.subscriptions.update(this.contribution.subscriptionId, {
        default_payment_method: flow.mandateId,
      });
    }

    if (this.account.mandateId) {
      log.info('Detach old payment method ' + this.account.mandateId);
      await detachPaymentMethod(this.account.mandateId);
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
    const isIncomplete =
      !!this.contribution.subscriptionId &&
      !!this.contact.membership?.isActive &&
      (await stripe.subscriptions.retrieve(this.contribution.subscriptionId))
        .status === 'incomplete';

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
