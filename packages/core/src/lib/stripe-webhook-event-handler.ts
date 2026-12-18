import { ActivityEventType } from '@beabee/beabee-common';

import { add } from 'date-fns/add';
import Stripe from 'stripe';

import { isDuplicateIndex } from '#utils/db';

import config from '../config/config.js';
import { getRepository } from '../database.js';
import { log as mainLogger } from '../logging.js';
import { Contact, Payment } from '../models/index.js';
import { StripeFlowProviderV2 } from '../providers/payment-flow/StripeFlowProviderV2.js';
import ActivityService from '../services/ActivityService.js';
import ContactRoleService from '../services/ContactRoleService.js';
import EmailService from '../services/EmailService.js';
import PaymentFlowServiceV2 from '../services/PaymentFlowServiceV2.js';
import PaymentService from '../services/PaymentService.js';
import { PaymentProviderName } from '../type/payment-provider-name.js';
import { STRIPE_WEBHOOK_EVENTS } from './stripe.js';
import {
  convertInvoiceToPayment,
  deleteSubscription,
  getPaymentFlowId,
  getSalesTaxRateObject,
  isAcceptedOneTimePaymentInvoice,
  isOneTimePaymentInvoice,
  isPaymentMethodReplacement,
  isTokenOneTimePaymentInvoice,
  stripe,
} from './stripe.js';

const log = mainLogger.child({ app: 'stripe-webhook-handler' });

/**
 * Handles all incoming Stripe webhook events and processes them according to their type.
 * This class contains methods for managing subscriptions, payments, and customer data
 * in response to Stripe events.
 */
export class StripeWebhookEventHandler {
  /**
   * Main entry point for processing Stripe webhook events
   * Routes the event to the appropriate handler based on its type
   * @param event The incoming Stripe webhook event
   */
  static async handleEvent(event: Stripe.Event): Promise<void> {
    log.info(`Processing webhook ${event.id} ${event.type}`);

    if (!STRIPE_WEBHOOK_EVENTS.includes(event.type as any)) {
      log.warning(`Unknown event type: ${event.type}`);
      return;
    }

    switch (event.type) {
      case 'customer.deleted':
        await this.handleCustomerDeleted(event.data.object);
        break;
      case 'customer.subscription.updated':
        await this.handleCustomerSubscriptionUpdated(
          event.data.object,
          event.data.previous_attributes
        );
        break;
      case 'customer.subscription.pending_update_expired':
        await this.handleCustomerSubscriptionPendingUpdateExpired(
          event.data.object
        );
        break;
      case 'customer.subscription.deleted':
        await this.handleCustomerSubscriptionDeleted(event.data.object);
        break;
      case 'invoice.created':
        await this.handleInvoiceCreated(event.data.object);
        break;
      case 'invoice.updated':
        try {
          await this.handleInvoiceUpdated(event.data.object);
        } catch (err) {
          // A concurrent event for the same invoice inserted the payment
          // first, a second attempt finds that payment and updates it
          if (!isDuplicateIndex(err, 'id')) throw err;
          await this.handleInvoiceUpdated(event.data.object);
        }
        break;
      case 'invoice.paid':
        await this.handleInvoicePaid(event.data.object);
        break;
      case 'invoice.payment_failed':
        await this.handleInvoicePaymentFailed(event.data.object);
        break;
      case 'invoice.voided':
        await this.handleInvoiceVoided(event.data.object);
        break;
      case 'invoice.marked_uncollectible':
        await this.handleInvoiceMarkedUncollectible(event.data.object);
        break;
      case 'payment_method.detached':
        await this.handlePaymentMethodDetached(event.data.object);
        break;
      case 'setup_intent.succeeded':
        await this.handleSetupIntentSucceeded(event.data.object);
        break;
    }
  }

  /**
   * Handles customer deletion by removing customer references from our system
   * @param customer The deleted Stripe customer
   */
  private static async handleCustomerDeleted(
    customer: Stripe.Customer
  ): Promise<void> {
    const contact = await PaymentService.getContactByAccount(
      PaymentProviderName.Stripe,
      'customerId',
      customer.id
    );
    if (contact) {
      log.info('Delete customer from ' + customer.id, {
        customerId: customer.id,
        contactId: contact.id,
      });
      await PaymentService.deleteAccount(contact, PaymentProviderName.Stripe);
    }
  }

  /**
   * Handles subscription updates: a subscription that never started revokes
   * the membership and drops a payment method that was never authenticated,
   * and a pending update that has been applied or expired resolves the
   * contact's next amount
   * @param subscription The updated Stripe subscription
   * @param previousAttributes The attributes changed by this update
   */
  private static async handleCustomerSubscriptionUpdated(
    subscription: Stripe.Subscription,
    previousAttributes?: Partial<Stripe.Subscription>
  ): Promise<void> {
    if (subscription.status === 'incomplete_expired') {
      const contact = await PaymentService.getContactBySubscription(
        subscription.id
      );
      if (contact) {
        log.info(
          `Subscription ${subscription.id} never started, revoking membership from ${contact.id}`
        );
        await this.dropUnattachedPaymentMethod(contact);
        await this.revokeUnpaidMembership(contact);
      }
    }

    if (previousAttributes?.pending_update && !subscription.pending_update) {
      const contact = await PaymentService.getContactBySubscription(
        subscription.id
      );
      const contribution =
        contact && (await PaymentService.getContribution(contact));
      const nextAmount = contribution?.nextAmount;
      // A next amount without the pending flag was scheduled for the renewal
      // after this update and must survive its expiry
      if (contact && contribution && nextAmount?.pending) {
        // Stripe only puts the new price on the items if the update was paid
        const applied =
          subscription.items.data[0]?.price.unit_amount ===
          nextAmount.chargeable;
        log.info(
          `Pending update for subscription ${subscription.id} ${applied ? 'applied' : 'expired'}`
        );
        await PaymentService.updateContribution(contact, contribution, {
          ...(applied && { monthlyAmount: nextAmount.monthly }),
          nextAmount: null,
        });
      }
    }
  }

  /**
   * Handles a pending update that expired because its payment was never
   * authenticated, by dropping the amount that was waiting for it. Stripe
   * sends no customer.subscription.updated event for an expiry
   * @param subscription The Stripe subscription whose pending update expired
   */
  private static async handleCustomerSubscriptionPendingUpdateExpired(
    subscription: Stripe.Subscription
  ): Promise<void> {
    const contact = await PaymentService.getContactBySubscription(
      subscription.id
    );
    const contribution =
      contact && (await PaymentService.getContribution(contact));
    // A next amount without the pending flag is scheduled for the renewal
    if (contact && contribution?.nextAmount?.pending) {
      log.info(`Pending update for subscription ${subscription.id} expired`);
      await PaymentService.updateContribution(contact, contribution, {
        nextAmount: null,
      });
    }
  }

  /**
   * Processes subscription cancellations and triggers appropriate contact updates
   * @param subscription The cancelled Stripe subscription
   */
  private static async handleCustomerSubscriptionDeleted(
    subscription: Stripe.Subscription
  ): Promise<void> {
    log.info('Cancel subscription ' + subscription.id);
    const contact = await PaymentService.getContactBySubscription(
      subscription.id
    );
    if (contact) {
      // Stripe cancels the subscription itself once payment retries are exhausted
      await PaymentService.cancelContribution(
        contact,
        subscription.cancellation_details?.reason === 'payment_failed'
          ? 'cancelled-contribution-payment-failed'
          : 'cancelled-contribution'
      );
    }
  }

  /**
   * Create a new payment record when an invoice is created and check if the tax
   * rates need updating, as the system-wide tax rate might have been changed since
   * the subscription was created.
   *
   * @param invoice The newly created Stripe invoice
   */
  private static async handleInvoiceCreated(
    invoice: Stripe.Invoice
  ): Promise<void> {
    // Stripe can deliver invoice.created after later events for the invoice
    // and more than once. Every other event is newer, so a payment one of
    // them stored is left as it is
    let payment = await getRepository(Payment).findOneBy({ id: invoice.id });
    if (!payment) {
      try {
        // Create the new payment entry
        payment = (await this.handleInvoiceUpdated(invoice)) ?? null;
      } catch (err) {
        // A concurrent invoice.updated inserted the payment first
        if (isDuplicateIndex(err, 'id')) {
          payment = await getRepository(Payment).findOneBy({ id: invoice.id });
        } else {
          throw err;
        }
      }
    }

    // Only invoices from subscriptions can have out-of-date tax rates because
    // the invoices are generated asynchronously after the subscription is created
    if (!payment?.subscriptionId) return;

    // Can't update non-draft invoices. This should never be a problem as only a
    // subscription's initial invoice is created in a finalised state, and the initial
    // invoice will have the current system tax rate applied.
    // https://docs.stripe.com/billing/invoices/subscription#update-first-invoice
    if (invoice.status !== 'draft') return;

    const taxRateObj = getSalesTaxRateObject('recurring');
    const invoiceTaxRateObj = invoice.default_tax_rates.map((rate) => rate.id);

    // If tax rates match then there's nothing to do
    if (this.taxRatesMatch(invoiceTaxRateObj, taxRateObj)) return;

    await this.updateInvoiceAndSubscriptionTaxRates(invoice, taxRateObj);
  }

  /**
   * Updates or creates a payment record in our system based on invoice updates
   *
   * @param invoice The updated Stripe invoice
   * @returns The updated or created payment record
   */
  public static async handleInvoiceUpdated(
    invoice: Stripe.Invoice
  ): Promise<Payment | undefined> {
    const payment = await this.findOrCreatePaymentForInvoice(invoice);
    if (!payment) return;

    if (
      isOneTimePaymentInvoice(invoice) &&
      (invoice.status === 'paid' ||
        invoice.status === 'void' ||
        invoice.status === 'uncollectible') &&
      invoice.default_payment_method
    ) {
      log.info('Detaching payment method for one-time invoice ' + invoice.id);
      try {
        await stripe.paymentMethods.detach(
          invoice.default_payment_method as string
        );
      } catch (err) {
        if (err instanceof Stripe.errors.StripeInvalidRequestError) {
          log.info('Payment method already detached for invoice ' + invoice.id);
        } else {
          throw err;
        }
      }
    }

    log.info('Updating payment for invoice ' + invoice.id);
    Object.assign(payment, convertInvoiceToPayment(invoice));

    return await getRepository(Payment).save(payment);
  }

  /**
   * Handle updating the contact's membership when an invoice is paid. Stripe
   * also sends an 'invoice.updated' event when an invoice is paid, so that
   * handler will take care of updating payment records (including for
   * non-subscription payments).
   *
   * @param invoice The paid Stripe invoice
   */
  public static async handleInvoicePaid(
    invoice: Stripe.Invoice,
    sendEmail = true
  ): Promise<void> {
    const contact = await this.getContactFromInvoice(invoice);
    if (!contact) return;

    log.info(`Invoice ${invoice.id} was paid`);

    if (invoice.subscription) {
      // Unlikely, just log for now
      if (invoice.lines.has_more) {
        log.error(`Invoice ${invoice.id} has too many lines`);
        return;
      }

      // Stripe docs say the subscription will always be the last line in the invoice
      const line = invoice.lines.data.slice(-1)[0];
      if (line.subscription !== invoice.subscription) {
        log.error(
          'Expected subscription to be last line on invoice' + invoice.id
        );
        return;
      }

      await this.completePaidStart(contact, invoice);
      await this.updateContributionAfterPayment(contact, line);
    } else if (isOneTimePaymentInvoice(invoice) && sendEmail) {
      await EmailService.sendTemplateToContact('one-time-donation', contact, {
        amount: invoice.total / 100,
      });
    }

    await ActivityService.addEvent({
      eventType: ActivityEventType.ContactPaymentSuccessful,
      targetId: contact.id,
      metadata: { paymentId: invoice.id },
    });
  }

  /**
   * When there are no more payment attempts for an invoice, mark it as
   * uncollectible so it doesn't remain open indefinitely.
   *
   * @param invoice The Stripe invoice
   */
  private static async handleInvoicePaymentFailed(
    invoice: Stripe.Invoice
  ): Promise<void> {
    const contact = await this.getContactFromInvoice(invoice);
    if (!contact) {
      log.info(
        `Ignoring failed payment for invoice ${invoice.id} with unknown customer`
      );
      return;
    }

    const intent =
      typeof invoice.payment_intent === 'string'
        ? await stripe.paymentIntents.retrieve(invoice.payment_intent)
        : invoice.payment_intent;
    log.info(`Payment failed for invoice ${invoice.id}`, {
      billingReason: invoice.billing_reason,
      attemptCount: invoice.attempt_count,
      nextPaymentAttempt: invoice.next_payment_attempt,
      intentStatus: intent?.status,
      errorCode: intent?.last_payment_error?.code,
      declineCode: intent?.last_payment_error?.decline_code,
    });

    // The payment hasn't failed while the member can still authenticate it,
    // Stripe sends the event again if they don't. Nobody is offered the
    // authentication of a one-time payment that charges a saved payment
    // method, so that one has failed
    if (
      intent?.status === 'requires_action' &&
      (!isOneTimePaymentInvoice(invoice) ||
        isTokenOneTimePaymentInvoice(invoice))
    ) {
      return;
    }

    // An event that is handled late can find the payment made since. Without
    // this a first payment's event would revoke the membership it paid for
    if (intent?.status === 'succeeded') {
      return;
    }

    await ActivityService.addEvent({
      eventType: ActivityEventType.ContactPaymentFailed,
      targetId: contact.id,
      metadata: { paymentId: invoice.id },
    });

    if (invoice.billing_reason === 'subscription_create') {
      await this.handleFirstPaymentFailed(contact, invoice);
    }

    // For now only handle one-time payment invoices
    // TODO: Consider handling subscription invoices too
    if (!isOneTimePaymentInvoice(invoice)) {
      return;
    }

    // The event holds the invoice as it was when the event was created, so a
    // redelivered or second failure event would still see it as open
    const currentInvoice = await stripe.invoices.retrieve(invoice.id);

    // At the moment just marks as uncollectible straight away and therefore
    // cancels any retry schedule. This could change in the future if it is
    // supported
    if (currentInvoice.status === 'open') {
      log.info(`Marking invoice ${invoice.id} as uncollectible `);
      await stripe.invoices.markUncollectible(invoice.id);

      // A member who pays with a confirmation token sees the payment fail in
      // the browser, unless they had been told that it was taken
      if (
        !isTokenOneTimePaymentInvoice(invoice) ||
        isAcceptedOneTimePaymentInvoice(currentInvoice)
      ) {
        await EmailService.sendTemplateToContact(
          'one-time-donation-failed',
          contact,
          { amount: invoice.total / 100 }
        );
      }
    }
  }

  /**
   * Ends a contribution whose first payment failed after its subscription had
   * started, as a direct debit's can, and revokes the membership it granted
   *
   * @param contact The contact the invoice belongs to
   * @param invoice The first invoice of a subscription
   */
  private static async handleFirstPaymentFailed(
    contact: Contact,
    invoice: Stripe.Invoice
  ): Promise<void> {
    const subscriptionId =
      typeof invoice.subscription === 'string'
        ? invoice.subscription
        : invoice.subscription?.id;
    const contribution = await PaymentService.getContribution(contact);
    if (
      !subscriptionId ||
      !contact.membership?.isActive ||
      // A contribution that was cancelled in the meantime has no subscription,
      // any other subscription has replaced this one
      (contribution.subscriptionId &&
        contribution.subscriptionId !== subscriptionId)
    ) {
      return;
    }

    // An incomplete subscription still waits for its first payment, and
    // revokes the membership itself if it expires
    const { status } = await stripe.subscriptions.retrieve(subscriptionId);
    if (status === 'incomplete' || status === 'incomplete_expired') {
      return;
    }

    log.info(
      `First payment for subscription ${subscriptionId} failed, revoking membership from ${contact.id}`
    );
    await this.revokeUnpaidMembership(contact, subscriptionId);
  }

  /**
   * Revokes the membership a subscription granted before its first payment,
   * and tells the contact that the contribution didn't start
   *
   * @param contact The contact
   * @param cancelSubscriptionId The subscription to cancel, if Stripe has not
   * ended it itself
   */
  private static async revokeUnpaidMembership(
    contact: Contact,
    cancelSubscriptionId?: string
  ): Promise<void> {
    await ContactRoleService.revokeContactRole(contact, 'member');
    // Cleared before the subscription is cancelled, so its
    // customer.subscription.deleted event finds no contribution to cancel
    await PaymentService.updateContribution(
      contact,
      await PaymentService.getContribution(contact),
      { subscriptionId: null }
    );
    if (cancelSubscriptionId) {
      await deleteSubscription(cancelSubscriptionId);
    }
    await EmailService.sendTemplateToContact(
      'contribution-didnt-start',
      contact
    );
  }

  /**
   * Add payment cancelled event when an invoice is marked voided
   *
   * @param invoice The Stripe invoice
   */
  private static async handleInvoiceVoided(
    invoice: Stripe.Invoice
  ): Promise<void> {
    const contact = await this.getContactFromInvoice(invoice);
    if (contact) {
      log.info('Invoice marked voided by Stripe');
      await ActivityService.addEvent({
        eventType: ActivityEventType.ContactPaymentCancelled,
        targetId: contact.id,
        metadata: null,
      });
    } else {
      log.info(`Ignoring voided invoice ${invoice.id} with unknown customer`);
    }
  }

  /**
   * Add payment cancelled event when an invoice is marked voided
   *
   * @param invoice The Stripe invoice
   */
  private static async handleInvoiceMarkedUncollectible(
    invoice: Stripe.Invoice
  ): Promise<void> {
    const contact = await this.getContactFromInvoice(invoice);
    if (contact) {
      log.info('Invoice marked uncollectible by Stripe');
      // Uncollectible payments are stored as failed (payment.status = failed). Emit an PaymentFailed event
      await ActivityService.addEvent({
        eventType: ActivityEventType.ContactPaymentFailed,
        targetId: contact.id,
        metadata: { paymentId: invoice.id },
      });
    } else {
      log.info(
        `Ignoring uncollectible invoice ${invoice.id} with unknown customer`
      );
    }
  }

  /**
   * Removes mandate references when a payment method is detached
   *
   * @param paymentMethod The detached Stripe payment method
   */
  private static async handlePaymentMethodDetached(
    paymentMethod: Stripe.PaymentMethod
  ): Promise<void> {
    const contact = await PaymentService.getContactByAccount(
      PaymentProviderName.Stripe,
      'mandateId',
      paymentMethod.id
    );
    if (contact) {
      log.info('Detached payment method ' + paymentMethod.id, {
        mandateId: paymentMethod.id,
        contactId: contact.id,
      });
      await PaymentService.updateAccount(contact, PaymentProviderName.Stripe, {
        mandateId: null,
      });
    }
  }

  /**
   * Finishes the payment of a setup intent that replaces a payment method.
   * The payment's flow says what else it changes, and whether the request
   * that started it has done all of this already. Without a flow only the
   * payment method is replaced. Only setup intents with our marker on one of
   * our customers count, a Stripe account sees others too
   *
   * @param setupIntent The succeeded Stripe setup intent
   */
  private static async handleSetupIntentSucceeded(
    setupIntent: Stripe.SetupIntent
  ): Promise<void> {
    const { customer, payment_method: paymentMethod } = setupIntent;
    if (
      !isPaymentMethodReplacement(setupIntent) ||
      typeof customer !== 'string' ||
      typeof paymentMethod !== 'string'
    ) {
      return;
    }

    const contact = await PaymentService.getContactByAccount(
      PaymentProviderName.Stripe,
      'customerId',
      customer
    );
    if (!contact) {
      return;
    }

    log.info(`Setup intent ${setupIntent.id} replaces a payment method`, {
      contactId: contact.id,
    });
    const flowId = getPaymentFlowId(setupIntent.metadata);
    const hasFlow =
      !!flowId &&
      (await PaymentFlowServiceV2.completeAuthenticatedPaymentFlow(
        contact,
        flowId,
        { customerId: customer, mandateId: paymentMethod }
      ));
    if (!hasFlow) {
      await new StripeFlowProviderV2(
        contact,
        await PaymentService.getProvider(contact, PaymentProviderName.Stripe)
      ).replacePaymentMethod(paymentMethod);
    }
  }

  /**
   * Carries out the start of a contribution that a paid invoice belongs to,
   * if the request that made it never did: the contact has paid for a
   * subscription they don't have
   *
   * @param contact The contact
   * @param invoice The paid invoice of a subscription
   */
  private static async completePaidStart(
    contact: Contact,
    invoice: Stripe.Invoice
  ): Promise<void> {
    const flowId = getPaymentFlowId(invoice.subscription_details?.metadata);
    const subscriptionId = invoice.subscription;
    if (
      !flowId ||
      typeof subscriptionId !== 'string' ||
      typeof invoice.customer !== 'string' ||
      (await PaymentService.getContribution(contact)).subscriptionId ===
        subscriptionId
    ) {
      return;
    }

    // One that was cancelled or replaced since is no longer active
    const subscription = await stripe.subscriptions.retrieve(subscriptionId);
    if (subscription.status !== 'active') {
      return;
    }
    const paymentMethod = subscription.default_payment_method;
    if (typeof paymentMethod !== 'string') {
      throw new Error(`Subscription ${subscriptionId} has no payment method`);
    }

    await PaymentFlowServiceV2.completePaidPaymentFlow(contact, flowId, {
      customerId: invoice.customer,
      mandateId: paymentMethod,
      subscription: {
        id: subscription.id,
        periodEnd: new Date(subscription.current_period_end * 1000),
        isPaid: true,
      },
    });
  }

  /**
   * Forgets a contact's payment method if it isn't attached to their
   * customer. A payment method only attaches once its first payment or its
   * setup succeeds
   *
   * @param contact The contact
   */
  private static async dropUnattachedPaymentMethod(
    contact: Contact
  ): Promise<void> {
    const account = (await PaymentService.getAccounts(contact)).find(
      (a) => a.provider === PaymentProviderName.Stripe
    );
    if (
      account?.mandateId &&
      !(await stripe.paymentMethods.retrieve(account.mandateId)).customer
    ) {
      log.info(`Drop unattached payment method ${account.mandateId}`);
      await PaymentService.updateAccount(contact, PaymentProviderName.Stripe, {
        mandateId: null,
      });
    }
  }

  /**
   * Retrieves the associated contact for an invoice based on the invoice
   * customer ID
   *
   * @param invoice The Stripe invoice
   * @returns The associated contact or null if not found
   */
  private static async getContactFromInvoice(
    invoice: Stripe.Invoice
  ): Promise<Contact | null> {
    if (!invoice.customer) {
      log.info('Ignoring invoice without customer ' + invoice.id);
      return null;
    }

    const contact = await PaymentService.getContactByAccount(
      PaymentProviderName.Stripe,
      'customerId',
      invoice.customer as string
    );
    if (!contact) {
      log.info('Ignoring invoice with unknown customer ' + invoice.id);
    }
    return contact;
  }

  /**
   * Finds or creates a payment record for an invoice
   * @param invoice The Stripe invoice
   * @returns The found or created payment record
   */
  private static async findOrCreatePaymentForInvoice(
    invoice: Stripe.Invoice
  ): Promise<Payment | undefined> {
    const payment = await getRepository(Payment).findOneBy({ id: invoice.id });
    if (payment) return payment;

    const contact = await this.getContactFromInvoice(invoice);
    if (!contact) return;

    const newPayment = new Payment();
    newPayment.id = invoice.id;
    newPayment.contact = contact;

    log.info(`Creating payment for ${contact.id} with invoice ${invoice.id}`);
    return newPayment;
  }

  /**
   * Compares two arrays of tax rate IDs for equality
   * @param invoiceRates Array of tax rate IDs from the invoice
   * @param taxRates Array of tax rate IDs to compare against
   * @returns True if the tax rates match
   */
  private static taxRatesMatch(
    invoiceRates: string[],
    taxRates: string[]
  ): boolean {
    return (
      invoiceRates.length === taxRates.length &&
      invoiceRates.every((rate) => taxRates.includes(rate))
    );
  }

  /**
   * Updates tax rates for both invoice and associated subscription
   * @param invoice The Stripe invoice to update
   * @param taxRateObj Array of tax rate IDs to apply
   */
  private static async updateInvoiceAndSubscriptionTaxRates(
    invoice: Stripe.Invoice,
    taxRateObj: string[]
  ): Promise<void> {
    const updateTaxRateObj = taxRateObj.length > 0 ? taxRateObj : '';

    log.info('Updating tax rate on invoice ' + invoice.id, {
      oldTaxRate: invoice.default_tax_rates.map((rate) => rate.id),
      newTaxRate: updateTaxRateObj,
    });

    await stripe.invoices.update(invoice.id, {
      default_tax_rates: updateTaxRateObj,
    });

    // Update the subscription if it exists
    if (invoice.subscription) {
      await this.updateSubscriptionTaxRates(
        invoice.subscription as string,
        updateTaxRateObj
      );
    }
  }

  /**
   * Updates tax rates for a subscription
   * @param subscriptionId The ID of the Stripe subscription
   * @param taxRates The tax rates to apply
   */
  private static async updateSubscriptionTaxRates(
    subscriptionId: string,
    taxRates: string[] | ''
  ): Promise<void> {
    const subscription = await stripe.subscriptions.retrieve(subscriptionId);
    if (
      subscription.status !== 'canceled' &&
      subscription.status !== 'incomplete_expired'
    ) {
      log.info(
        `Updating tax rate on subscription ${subscriptionId} with status ${subscription.status}`
      );
      await stripe.subscriptions.update(subscriptionId, {
        default_tax_rates: taxRates,
      });
    }
  }

  /**
   * Extends the contact's membership based on a successful contribution
   * payment. If the contact has a next contribution amount and this payment
   * matches it, then "activate" the next amount by updating the monthly
   * contribution.
   *
   * @param contact The contact with their contribution
   * @param line The invoice line item containing period and amount information
   */
  private static async updateContributionAfterPayment(
    contact: Contact,
    line: Stripe.InvoiceLineItem
  ): Promise<void> {
    await ContactRoleService.extendContactRole(
      contact,
      'member',
      add(new Date(line.period.end * 1000), config.gracePeriod)
    );

    const contribution = await PaymentService.getContribution(contact);
    const nextAmount = contribution.nextAmount;
    if (line.amount === nextAmount?.chargeable) {
      await PaymentService.updateContribution(contact, contribution, {
        monthlyAmount: nextAmount.monthly,
        nextAmount: null,
      });
    }
  }
}
