import { ActivityEventType, PaymentStatus } from '@beabee/beabee-common';

import { add } from 'date-fns/add';
import Stripe from 'stripe';
import { Not } from 'typeorm';

import { isDuplicateIndex } from '#utils/db';

import config from '../config/config.js';
import { getRepository } from '../database.js';
import { log as mainLogger } from '../logging.js';
import { Contact, Payment } from '../models/index.js';
import ActivityService from '../services/ActivityService.js';
import ContactRoleService from '../services/ContactRoleService.js';
import ContactsService from '../services/ContactsService.js';
import EmailService from '../services/EmailService.js';
import PaymentService from '../services/PaymentService.js';
import { STRIPE_WEBHOOK_EVENTS } from './stripe.js';
import {
  convertInvoiceToPayment,
  getSalesTaxRateObject,
  isOneTimePaymentInvoice,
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
      'customerId',
      customer.id
    );
    if (contact) {
      log.info('Delete customer from ' + customer.id, {
        customerId: customer.id,
        contactId: contact.id,
      });
      await PaymentService.updateData(contact, {
        customerId: null,
      });
    }
  }

  /**
   * Handles subscription updates: a subscription that never started revokes
   * the membership, and a pending update that has been applied or expired
   * resolves the contact's next amount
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
        await ContactRoleService.revokeContactRole(contact, 'member');
        await PaymentService.updateData(contact, {
          subscriptionId: null,
        });
        await EmailService.sendTemplateToContact(
          'contribution-didnt-start',
          contact
        );
      }
    }

    if (previousAttributes?.pending_update && !subscription.pending_update) {
      const contact = await PaymentService.getContactBySubscription(
        subscription.id
      );
      const nextAmount =
        contact && (await PaymentService.getContribution(contact)).nextAmount;
      // A next amount without the pending flag was scheduled for the renewal
      // after this update and must survive its expiry
      if (contact && nextAmount?.pending) {
        // Stripe only puts the new price on the items if the update was paid
        const applied =
          subscription.items.data[0]?.price.unit_amount ===
          nextAmount.chargeable;
        log.info(
          `Pending update for subscription ${subscription.id} ${applied ? 'applied' : 'expired'}`
        );
        if (applied) {
          await ContactsService.updateContact(contact, {
            contributionMonthlyAmount: nextAmount.monthly,
          });
        }
        await PaymentService.updateData(contact, {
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
    const nextAmount =
      contact && (await PaymentService.getContribution(contact)).nextAmount;
    // A next amount without the pending flag is scheduled for the renewal
    if (contact && nextAmount?.pending) {
      log.info(`Pending update for subscription ${subscription.id} expired`);
      await PaymentService.updateData(contact, { nextAmount: null });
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
      await ContactsService.cancelContactContribution(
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

    return await this.savePayment(payment, invoice);
  }

  /**
   * Stores an invoice in its payment. Only handleInvoicePaid makes a payment
   * successful, and nothing changes the status after that, so an invoice that
   * is paid is stored without its status
   *
   * @param payment The invoice's payment, as findOrCreatePaymentForInvoice returns it
   * @param invoice The Stripe invoice
   * @returns The payment
   */
  private static async savePayment(
    payment: Payment,
    invoice: Stripe.Invoice
  ): Promise<Payment> {
    log.info('Updating payment for invoice ' + invoice.id);
    const { status, ...data } = convertInvoiceToPayment(invoice);
    const isPaid = status === PaymentStatus.Successful;

    // A payment that is not stored yet has no creation date
    if (!payment.createdAt) {
      Object.assign(payment, data, {
        status: isPaid ? PaymentStatus.Pending : status,
      });
      await getRepository(Payment).insert(payment);
      return payment;
    }

    // Events for one invoice are handled at the same time, so the status is
    // checked by the statement that writes it. An invoice that is not paid
    // is older than a successful payment and is left out
    await getRepository(Payment).update(
      isPaid
        ? { id: payment.id }
        : { id: payment.id, status: Not(PaymentStatus.Successful) },
      isPaid ? data : { ...data, status }
    );
    return Object.assign(payment, data);
  }

  /**
   * Makes the payment of a paid invoice successful
   *
   * @param invoice The paid Stripe invoice
   * @returns Whether this call changed the payment, which only the first of
   * several deliveries of the event does
   */
  private static async markPaymentSuccessful(
    invoice: Stripe.Invoice
  ): Promise<boolean> {
    // Stripe can deliver invoice.paid before any other event for the invoice
    const payment = await this.findOrCreatePaymentForInvoice(invoice);
    if (!payment) return false;

    if (!payment.createdAt) {
      try {
        await this.savePayment(payment, invoice);
      } catch (err) {
        // A concurrent event for the same invoice inserted the payment first
        if (!isDuplicateIndex(err, 'id')) throw err;
      }
    }

    const result = await getRepository(Payment).update(
      { id: invoice.id, status: Not(PaymentStatus.Successful) },
      { status: PaymentStatus.Successful }
    );
    return result.affected === 1;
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

      await this.updateContributionAfterPayment(contact, line);
    }

    // Stripe can deliver an event more than once. The membership above is
    // extended to the same date each time, the rest happens once
    if (!(await this.markPaymentSuccessful(invoice))) {
      log.info(`Invoice ${invoice.id} was already handled as paid`);
      return;
    }

    if (isOneTimePaymentInvoice(invoice) && sendEmail) {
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

    await ActivityService.addEvent({
      eventType: ActivityEventType.ContactPaymentFailed,
      targetId: contact.id,
      metadata: { paymentId: invoice.id },
    });

    // For now only handle one-time payment invoices
    // TODO: Consider handling subscription invoices too
    if (!isOneTimePaymentInvoice(invoice)) {
      return;
    }

    // The event holds the invoice as it was when the event was created, so a
    // redelivered or second failure event would still see it as open
    const { status } = await stripe.invoices.retrieve(invoice.id);

    // At the moment just marks as uncollectible straight away and therefore
    // cancels any retry schedule. This could change in the future if it is
    // supported
    if (status === 'open') {
      log.info(`Marking invoice ${invoice.id} as uncollectible `);
      await stripe.invoices.markUncollectible(invoice.id);

      await EmailService.sendTemplateToContact(
        'one-time-donation-failed',
        contact,
        { amount: invoice.total / 100 }
      );
    }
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
      'mandateId',
      paymentMethod.id
    );
    if (contact) {
      log.info('Detached payment method ' + paymentMethod.id, {
        mandateId: paymentMethod.id,
        contactId: contact.id,
      });
      await PaymentService.updateData(contact, {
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

    const { nextAmount } = await PaymentService.getContribution(contact);
    if (line.amount === nextAmount?.chargeable) {
      await ContactsService.updateContact(contact, {
        contributionMonthlyAmount: nextAmount.monthly,
      });
      await PaymentService.updateData(contact, {
        nextAmount: null,
      });
    }
  }
}
