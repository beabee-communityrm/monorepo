import {
  ContributionPeriod,
  PaymentMethod,
  PaymentSource,
  PaymentStatus,
  PaymentType,
} from '@beabee/beabee-common';

import { differenceInMonths } from 'date-fns/differenceInMonths';
import Stripe from 'stripe';

import config from '#config/config';
import { currentLocale } from '#locale';
import { log as mainLogger } from '#logging';
import { type Payment } from '#models/Payment';
import OptionsService from '#services/OptionsService';
import {
  PaymentFlowFormCreateOneTimePayment,
  UpdateContributionForm,
} from '#type/index';
import { maskEmail } from '#utils/log';
import { getChargeableAmount } from '#utils/payment';

// Stripe webhook events that we handle
export const STRIPE_WEBHOOK_EVENTS = [
  'customer.deleted',
  'customer.subscription.updated',
  'customer.subscription.pending_update_expired',
  'customer.subscription.deleted',
  'invoice.created',
  'invoice.updated',
  'invoice.paid',
  'invoice.payment_failed',
  'invoice.voided',
  'invoice.marked_uncollectible',
  'payment_method.detached',
  'setup_intent.succeeded',
] as const;

// Marks the setup intents that replace a contact's payment method
const REPLACE_PAYMENT_METHOD_METADATA = {
  'beabee-setup-intent-type': 'replace-payment-method',
};
// Where such a setup intent, and a subscription a confirmation token pays
// for, keep the ID of their payment flow
const PAYMENT_FLOW_ID_METADATA = 'beabee-payment-flow-id';

// Marks the invoice of a one-time payment. One that charges a payment method
// saved for it has the method detached once it is settled, one the member
// pays with a confirmation token saves none
const ONE_TIME_INVOICE_TYPE_METADATA = 'beabee-invoice-type';
const ONE_TIME_INVOICE_TYPE = 'one-time-payment-detach-mandate';
const ONE_TIME_TOKEN_INVOICE_TYPE = 'one-time-payment';
const ONE_TIME_ACCEPTED_METADATA = 'beabee-payment-accepted';

const log = mainLogger.child({ app: 'stripe-utils' });

export const stripe = new Stripe(config.stripe.secretKey, {
  apiVersion: config.stripe.version,
  typescript: true,
});

export function getSalesTaxRateObject(
  type: 'recurring' | 'one-time'
): string[] {
  const taxRateId = OptionsService.getText(`stripe-tax-rate-${type}-id`);
  return taxRateId ? [taxRateId] : [];
}

/**
 * Update the sales tax rate, disabling the previous one if needed
 *
 * @param type The type of tax rate to update
 * @param percentage The new sales tax rate percentage or null to disable
 */
export async function updateSalesTaxRate(
  type: 'recurring' | 'one-time',
  percentage: number | null
): Promise<void> {
  const id = OptionsService.getText(`stripe-tax-rate-${type}-id`);

  if (id) {
    const taxRate = await stripe.taxRates.retrieve(id);
    // Tax rate is already set to the right percentage, do nothing
    if (taxRate.percentage === percentage) {
      log.info(`Sales tax rate for ${type} is already ${percentage}%`);
      return;
    }

    log.info(`Disabling current ${type} sales tax rate`);
    await stripe.taxRates.update(id, { active: false });
  }

  if (percentage === null) {
    await OptionsService.set(`stripe-tax-rate-${type}-id`, '');
  } else {
    log.info(`Setting new ${type} sales tax rate to ${percentage}%`);
    const taxRate = await stripe.taxRates.create({
      percentage: percentage,
      active: true,
      inclusive: true,
      display_name: currentLocale().paymentLabels.taxRateDisplayName,
    });

    await OptionsService.set(`stripe-tax-rate-${type}-id`, taxRate.id);
  }
}

/**
 * Convert a payment form and method into a Stripe price data object.
 *
 * @param form The contribution form
 * @param paymentMethod The payment method
 * @returns A Stripe price data object
 */
export function getPriceData(
  form: UpdateContributionForm,
  paymentMethod: PaymentMethod
): Stripe.SubscriptionCreateParams.Item.PriceData {
  return {
    currency: config.currencyCode,
    product: OptionsService.getText('stripe-membership-product-id'),
    recurring: {
      interval: form.period === ContributionPeriod.Monthly ? 'month' : 'year',
    },
    unit_amount: getChargeableAmount(form, paymentMethod),
  };
}

/**
 * Calculate the proration amount and time for a subscription item.
 *
 * @param subscription The subscription to prorate
 * @param subscriptionItem The subscription item to prorate ti
 * @returns The amount to prorate and the time to prorate at
 */
async function calculateProrationParams(
  subscription: Stripe.Subscription,
  subscriptionItem: Stripe.InvoiceRetrieveUpcomingParams.SubscriptionItem
) {
  // Prorate by whole months
  const monthsLeft = Math.max(
    0,
    differenceInMonths(subscription.current_period_end * 1000, new Date())
  );
  // Calculate exact number of seconds to remove (rather than just "one month")
  // as this aligns with Stripe's calculations
  const prorationTime = Math.floor(
    subscription.current_period_end -
      (subscription.current_period_end - subscription.current_period_start) *
        (monthsLeft / 12)
  );

  const invoice = await stripe.invoices.retrieveUpcoming({
    subscription: subscription.id,
    subscription_items: [subscriptionItem],
    subscription_proration_date: prorationTime,
  });

  const prorationAmount = invoice.lines.data
    .filter((item) => item.proration)
    .reduce((total, item) => total + item.amount, 0);

  return {
    // Only prorate amounts above 100 cents. This aligns with GoCardless's minimum
    // amount and is much simpler than trying to calculate the minimum payment per
    // payment method
    prorationAmount:
      prorationAmount >= 0 && prorationAmount < 100 ? 0 : prorationAmount,
    prorationTime,
  };
}

export const getCreateSubscriptionParams = (
  customerId: string,
  form: UpdateContributionForm,
  paymentMethod: PaymentMethod,
  renewalDate?: Date
): Stripe.SubscriptionCreateParams => {
  return {
    customer: customerId,
    items: [{ price_data: getPriceData(form, paymentMethod) }],
    ...(renewalDate &&
      renewalDate > new Date() && {
        billing_cycle_anchor: Math.floor(+renewalDate / 1000),
        proration_behavior: 'none',
      }),
    default_tax_rates: getSalesTaxRateObject('recurring'),
  };
};

/**
 * Create a new subscription in Stripe, optionally starting at a specific date.
 * It charges the customer's saved payment method and keeps it as its own
 *
 * @param customerId The Stripe customer ID
 * @param mandateId The ID of the customer's saved payment method
 * @param form The payment form data
 * @param paymentMethod The payment method to use
 * @param renewalDate The date the subscription should start
 * @returns The new Stripe subscription
 */
export async function createSubscription(
  customerId: string,
  mandateId: string,
  form: UpdateContributionForm,
  paymentMethod: PaymentMethod,
  renewalDate?: Date
): Promise<Stripe.Subscription> {
  log.info('Creating subscription on ' + customerId, {
    form,
    renewalDate,
  });
  return await stripe.subscriptions.create({
    ...getCreateSubscriptionParams(
      customerId,
      form,
      paymentMethod,
      renewalDate
    ),
    default_payment_method: mandateId,
    off_session: true,
    expand: ['latest_invoice.payment_intent'],
  });
}

/**
 * Create a new subscription in Stripe that the member pays for in the
 * browser, and confirm its first payment with their confirmation token. The
 * subscription keeps the payment method as its own. A subscription that
 * can't be confirmed is removed again
 *
 * @param customerId The Stripe customer ID
 * @param form The payment form data
 * @param paymentMethod The payment method the token is for
 * @param token The ID of the confirmation token
 * @param flowId The ID of the payment flow, which the subscription names
 * @returns The new subscription and the payment the token confirmed
 */
export async function createSubscriptionWithToken(
  customerId: string,
  form: UpdateContributionForm,
  paymentMethod: PaymentMethod,
  token: string,
  flowId: string
): Promise<{
  subscription: Stripe.Subscription;
  intent: Stripe.PaymentIntent;
}> {
  log.info('Creating subscription to confirm on ' + customerId, { form });
  const subscription = await stripe.subscriptions.create({
    ...getCreateSubscriptionParams(customerId, form, paymentMethod),
    payment_behavior: 'default_incomplete',
    payment_settings: {
      // Stripe otherwise offers the account's default types, which leaves
      // out SEPA
      payment_method_types: [paymentMethodToStripeType(paymentMethod)],
      save_default_payment_method: 'on_subscription',
    },
    metadata: { [PAYMENT_FLOW_ID_METADATA]: flowId },
    expand: ['latest_invoice.payment_intent'],
  });

  try {
    const paymentIntent = getInvoicePaymentIntent(subscription.latest_invoice);
    if (!paymentIntent) {
      throw new Error(`Subscription ${subscription.id} has nothing to pay`);
    }
    const intent = await stripe.paymentIntents.confirm(paymentIntent.id, {
      confirmation_token: token,
    });
    return { subscription, intent };
  } catch (err) {
    log.info(`Subscription ${subscription.id} was not confirmed, cancelling`);
    await deleteSubscription(subscription.id);
    throw err;
  }
}

/**
 * Save a new payment method for a customer by confirming a setup intent with
 * the member's confirmation token. The setup intent is marked as one of ours
 * and names the payment flow it belongs to
 *
 * @param customerId The Stripe customer ID
 * @param paymentMethod The payment method the token is for
 * @param token The ID of the confirmation token
 * @param flowId The ID of the payment flow
 * @returns The setup intent
 */
export async function setupPaymentMethodWithToken(
  customerId: string,
  paymentMethod: PaymentMethod,
  token: string,
  flowId: string
): Promise<Stripe.SetupIntent> {
  log.info('Setting up a new payment method on ' + customerId);
  return await stripe.setupIntents.create({
    customer: customerId,
    confirm: true,
    confirmation_token: token,
    payment_method_types: [paymentMethodToStripeType(paymentMethod)],
    metadata: {
      ...REPLACE_PAYMENT_METHOD_METADATA,
      [PAYMENT_FLOW_ID_METADATA]: flowId,
    },
  });
}

/**
 * Get the payment flow that a setup intent which replaces a payment method,
 * or a subscription a confirmation token pays for, belongs to
 *
 * @param metadata The metadata of the setup intent or the subscription
 * @returns The ID of the payment flow, if the metadata names one
 */
export function getPaymentFlowId(
  metadata: Stripe.Metadata | null | undefined
): string | undefined {
  return metadata?.[PAYMENT_FLOW_ID_METADATA];
}

/**
 * Whether a setup intent replaces a contact's payment method
 *
 * @param setupIntent The setup intent
 * @returns Whether it carries our marker
 */
export function isPaymentMethodReplacement(
  setupIntent: Stripe.SetupIntent
): boolean {
  return Object.entries(REPLACE_PAYMENT_METHOD_METADATA).every(
    ([key, value]) => setupIntent.metadata?.[key] === value
  );
}

/**
 * Detach a payment method from its customer. One that isn't attached is left
 * as it is: a payment method only attaches once the member has authenticated
 * it
 *
 * @param paymentMethodId The payment method ID
 */
export async function detachPaymentMethod(
  paymentMethodId: string
): Promise<void> {
  try {
    await stripe.paymentMethods.detach(paymentMethodId);
  } catch (err) {
    if (!(err instanceof Stripe.errors.StripeInvalidRequestError)) {
      throw err;
    }
    log.info(`Payment method ${paymentMethodId} is not attached`);
  }
}

/**
 * Get the client secret for a subscription whose latest payment needs the
 * member's authentication
 *
 * @param subscription The subscription, expanded with its latest payment intent
 * @returns The client secret, if the payment needs authentication
 */
export function getRequiresActionClientSecret(
  subscription: Stripe.Subscription
): string | undefined {
  const intent = getInvoicePaymentIntent(subscription.latest_invoice);
  return intent?.status === 'requires_action' && intent.client_secret
    ? intent.client_secret
    : undefined;
}

/**
 * Get the failure code for a new subscription whose first payment was declined
 *
 * @param subscription The subscription, expanded with its latest payment intent
 * @returns The decline code, if the first payment failed
 */
export function getFailedFirstPaymentCode(
  subscription: Stripe.Subscription
): string | undefined {
  const intent = getInvoicePaymentIntent(subscription.latest_invoice);
  if (
    subscription.status === 'incomplete' &&
    intent?.status === 'requires_payment_method'
  ) {
    const error = intent.last_payment_error;
    return error?.decline_code || error?.code || 'generic_decline';
  }
}

/**
 * Get the expanded payment intent of an expanded invoice
 *
 * @param invoice The invoice, expanded with its payment intent
 * @returns The payment intent, if there is one
 */
function getInvoicePaymentIntent(
  invoice: Stripe.Subscription['latest_invoice']
): Stripe.PaymentIntent | undefined {
  const intent = typeof invoice === 'object' && invoice?.payment_intent;
  return typeof intent === 'object' && intent ? intent : undefined;
}

/**
 * Update a subscription with a new payment method or amount.
 *
 * @param subscriptionId
 * @param form
 * @param paymentMethod
 * @returns
 */
export async function updateSubscription(
  subscriptionId: string,
  form: UpdateContributionForm,
  paymentMethod: PaymentMethod
): Promise<{ subscription: Stripe.Subscription; startNow: boolean }> {
  const subscription = await stripe.subscriptions.retrieve(subscriptionId, {
    expand: ['schedule'],
  });
  const newSubscriptionItem = {
    id: subscription.items.data[0].id,
    price_data: getPriceData(form, paymentMethod),
  };

  const { prorationAmount, prorationTime } = await calculateProrationParams(
    subscription,
    newSubscriptionItem
  );

  log.info('Preparing update subscription for ' + subscription.id, {
    renewalDate: new Date(subscription.current_period_end * 1000),
    prorationDate: new Date(prorationTime * 1000),
    prorationAmount,
    form,
  });

  // Clear any previous schedule
  const oldSchedule =
    subscription.schedule as Stripe.SubscriptionSchedule | null;
  if (
    oldSchedule?.status === 'active' ||
    oldSchedule?.status === 'not_started'
  ) {
    log.info(`Releasing schedule ${oldSchedule.id} for ${subscription.id}`);
    await stripe.subscriptionSchedules.release(oldSchedule.id);
  }

  const startNow =
    prorationAmount === 0 || (prorationAmount > 0 && form.prorate);

  if (startNow) {
    const params: Stripe.SubscriptionUpdateParams = {
      items: [newSubscriptionItem],
      expand: ['latest_invoice.payment_intent'],
      ...(prorationAmount > 0
        ? {
            proration_behavior: 'always_invoice',
            proration_date: prorationTime,
            // Only apply the new price once the proration invoice is paid,
            // otherwise a payment that needs authentication leaves the
            // subscription on the new price with an invoice nobody can pay.
            // Stripe rejects it for debit methods such as SEPA
            ...((paymentMethod === PaymentMethod.StripeCard ||
              paymentMethod === PaymentMethod.StripePayPal) && {
              payment_behavior: 'pending_if_incomplete',
            }),
          }
        : {
            proration_behavior: 'none',
            // Force it to change at the start of the next period, this is
            // important when changing from monthly to annual as otherwise
            // Stripe starts the new billing cycle immediately
            trial_end: subscription.current_period_end,
          }),
    };

    // Start new contribution immediately (monthly or prorated annuals)
    log.info(`Updating subscription for ${subscription.id}`);
    const updated = await stripe.subscriptions.update(subscriptionId, params);
    if (updated.pending_update) {
      log.info(`Subscription ${subscription.id} update is pending payment`);
      return { subscription: updated, startNow: false };
    }
  } else {
    // Schedule the change for the next period
    log.info(`Creating new schedule for ${subscription.id}`);
    const schedule = await stripe.subscriptionSchedules.create({
      from_subscription: subscription.id,
    });

    await stripe.subscriptionSchedules.update(schedule.id, {
      phases: [
        {
          start_date: schedule.phases[0].start_date,
          end_date: schedule.phases[0].end_date,
          items: [{ price: schedule.phases[0].items[0].price as string }],
        },
        {
          start_date: schedule.phases[0].end_date,
          items: [{ price_data: newSubscriptionItem.price_data }],
        },
      ],
    });
  }

  return { subscription, startNow };
}

/**
 * Delete a subscription in Stripe, ignoring missing subscription errors.
 *
 * @param subscriptionId The subscription ID
 */
export async function deleteSubscription(
  subscriptionId: string
): Promise<void> {
  try {
    await stripe.subscriptions.cancel(subscriptionId);
  } catch (error) {
    // Ignore resource missing errors, the subscription might have been already removed
    if (
      !(error instanceof Stripe.errors.StripeInvalidRequestError) ||
      error.code !== 'resource_missing'
    ) {
      throw error;
    }
  }
}

/**
 * Create a customer in Stripe
 *
 * @param contact The contact information
 * @param vatNumber The VAT number to attach to the customer
 * @returns The Stripe customer ID
 */
export async function createCustomer(
  contact: { email: string; firstname: string; lastname: string },
  vatNumber?: string | null
): Promise<string> {
  log.info('Create new customer for ' + maskEmail(contact.email));
  const customer = await stripe.customers.create({
    email: contact.email,
    name: `${contact.firstname} ${contact.lastname}`,
    ...(vatNumber && { tax_id_data: [{ type: 'eu_vat', value: vatNumber }] }),
  });
  return customer.id;
}

/**
 * Create a customer in Stripe if needed and attach the payment mandate to them.
 *
 * @param contact The contact information
 * @param customerId The existing customer ID or null to create a new one
 * @param mandateId The payment mandate ID
 * @param vatNumber The VAT number to attach to the customer
 * @returns The Stripe customer ID
 */
export async function ensureCustomerAndAttachPayment(
  contact: { email: string; firstname: string; lastname: string },
  customerId: string | null,
  mandateId: string,
  vatNumber?: string | null
): Promise<string> {
  customerId ||= await createCustomer(contact, vatNumber);

  log.info('Attach payment method ' + mandateId + ' to customer ' + customerId);
  await stripe.paymentMethods.attach(mandateId, {
    customer: customerId,
  });

  return customerId;
}

/**
 * Create a one-time payment
 *
 * @param customerId The ID of the customer
 * @param mandateId The ID of the payment mandate
 * @param form The payment form
 * @param paymentMethod The payment method
 */
export async function chargeOneTimePayment(
  customerId: string,
  mandateId: string,
  form: PaymentFlowFormCreateOneTimePayment,
  paymentMethod: PaymentMethod
): Promise<void> {
  log.info('Creating one-time payment on ' + customerId);

  const invoice = await stripe.invoices.create({
    customer: customerId,
    default_payment_method: mandateId,
    collection_method: 'charge_automatically',
    auto_advance: true,
    currency: config.currencyCode,
    metadata: { [ONE_TIME_INVOICE_TYPE_METADATA]: ONE_TIME_INVOICE_TYPE },
    default_tax_rates: getSalesTaxRateObject('one-time'),
  });

  await stripe.invoiceItems.create({
    customer: customerId,
    invoice: invoice.id,
    amount: getChargeableAmount(form, paymentMethod),
    description: 'One-time payment',
  });

  await stripe.invoices.pay(invoice.id);
}

/**
 * Create a one-time payment that the member pays for in the browser, and
 * confirm it with their confirmation token. The payment method is not saved.
 * A declined payment leaves its invoice open, for the event of the failure
 * to settle. An invoice that can't be confirmed for another reason is voided.
 * The invoice of a payment that is accepted but not paid yet, as a direct
 * debit is, says so: the member is told that it was taken
 *
 * @param customerId The ID of the customer
 * @param form The payment form
 * @param paymentMethod The payment method the token is for
 * @param token The ID of the confirmation token
 * @returns The ID of the invoice and the payment intent the token confirmed
 */
export async function chargeOneTimePaymentWithToken(
  customerId: string,
  form: PaymentFlowFormCreateOneTimePayment,
  paymentMethod: PaymentMethod,
  token: string
): Promise<{ invoiceId: string; intent: Stripe.PaymentIntent }> {
  log.info('Creating one-time payment to confirm on ' + customerId);

  const { id: invoiceId } = await stripe.invoices.create({
    customer: customerId,
    collection_method: 'charge_automatically',
    // Stripe would otherwise attempt and retry the payment itself
    auto_advance: false,
    currency: config.currencyCode,
    metadata: { [ONE_TIME_INVOICE_TYPE_METADATA]: ONE_TIME_TOKEN_INVOICE_TYPE },
    default_tax_rates: getSalesTaxRateObject('one-time'),
    payment_settings: {
      // Stripe otherwise offers the account's default types, which leaves
      // out SEPA
      payment_method_types: [paymentMethodToStripeType(paymentMethod)],
    },
  });

  await stripe.invoiceItems.create({
    customer: customerId,
    invoice: invoiceId,
    amount: getChargeableAmount(form, paymentMethod),
    description: 'One-time payment',
  });

  const invoice = await stripe.invoices.finalizeInvoice(invoiceId, {
    auto_advance: false,
    expand: ['payment_intent'],
  });

  let intent: Stripe.PaymentIntent;
  try {
    const paymentIntent = getInvoicePaymentIntent(invoice);
    if (!paymentIntent) {
      throw new Error(`Invoice ${invoiceId} has nothing to confirm`);
    }
    intent = await stripe.paymentIntents.confirm(paymentIntent.id, {
      confirmation_token: token,
    });
  } catch (err) {
    if (!(err instanceof Stripe.errors.StripeCardError)) {
      log.info(`Invoice ${invoiceId} was not confirmed, voiding`);
      await stripe.invoices.voidInvoice(invoiceId);
    }
    throw err;
  }

  if (intent.status === 'processing') {
    await stripe.invoices.update(invoiceId, {
      metadata: { [ONE_TIME_ACCEPTED_METADATA]: 'true' },
    });
  }
  return { invoiceId, intent };
}

/**
 * Void the invoice of a one-time payment that still waits for the member's
 * authentication. A voided invoice can't be paid by a late authentication
 *
 * @param invoiceId The ID of the invoice
 * @returns Whether the invoice was voided
 */
export async function voidUnauthenticatedOneTimePayment(
  invoiceId: string
): Promise<boolean> {
  const invoice = await stripe.invoices.retrieve(invoiceId, {
    expand: ['payment_intent'],
  });
  if (
    !isTokenOneTimePaymentInvoice(invoice) ||
    invoice.status !== 'open' ||
    getInvoicePaymentIntent(invoice)?.status !== 'requires_action'
  ) {
    return false;
  }

  log.info(`Voiding invoice ${invoiceId}, it was never authenticated`);
  await stripe.invoices.voidInvoice(invoiceId);
  return true;
}

/**
 * Whether an invoice is for a one-time payment
 *
 * @param invoice The invoice
 * @returns Whether it carries one of our markers for a one-time payment
 */
export function isOneTimePaymentInvoice(invoice: Stripe.Invoice): boolean {
  const type = invoice.metadata?.[ONE_TIME_INVOICE_TYPE_METADATA];
  return type === ONE_TIME_INVOICE_TYPE || type === ONE_TIME_TOKEN_INVOICE_TYPE;
}

/**
 * Whether an invoice is for a one-time payment that the member pays with a
 * confirmation token
 *
 * @param invoice The invoice
 * @returns Whether it carries our marker for such a payment
 */
export function isTokenOneTimePaymentInvoice(invoice: Stripe.Invoice): boolean {
  return (
    invoice.metadata?.[ONE_TIME_INVOICE_TYPE_METADATA] ===
    ONE_TIME_TOKEN_INVOICE_TYPE
  );
}

/**
 * Whether the member was told that the one-time payment of an invoice was
 * taken, while it was still on its way
 *
 * @param invoice The invoice
 * @returns Whether the invoice carries the marker for it
 */
export function isAcceptedOneTimePaymentInvoice(
  invoice: Stripe.Invoice
): boolean {
  return invoice.metadata?.[ONE_TIME_ACCEPTED_METADATA] === 'true';
}

/**
 * Convert a payment method to a Stripe payment type.
 *
 * @param method The payment method
 * @returns The Stripe payment type
 */
export function paymentMethodToStripeType(
  method: PaymentMethod
): 'card' | 'sepa_debit' | 'bacs_debit' | 'paypal' | 'ideal' {
  switch (method) {
    case PaymentMethod.StripeCard:
      return 'card';
    case PaymentMethod.StripeSEPA:
      return 'sepa_debit';
    case PaymentMethod.StripeBACS:
      return 'bacs_debit';
    case PaymentMethod.StripePayPal:
      return 'paypal';
    case PaymentMethod.StripeIdeal:
      return 'ideal';
    case PaymentMethod.GoCardlessDirectDebit:
      return 'bacs_debit';
    case PaymentMethod.Manual:
      throw new Error('A manual payment has no Stripe payment type');
  }
}

/**
 * Convert a Stripe payment type to a payment method, mirrors
 * paymentMethodToStripeType.
 *
 * @param type The Stripe payment type
 * @returns The payment method
 */
export function stripeTypeToPaymentMethod(
  type: Stripe.PaymentMethod.Type
): PaymentMethod {
  switch (type) {
    case 'card':
      return PaymentMethod.StripeCard;
    case 'sepa_debit':
      return PaymentMethod.StripeSEPA;
    case 'bacs_debit':
      return PaymentMethod.StripeBACS;
    case 'paypal':
      return PaymentMethod.StripePayPal;
    case 'ideal':
      return PaymentMethod.StripeIdeal;
    default:
      throw new Error('Unexpected Stripe payment type');
  }
}

/**
 * Retrieve the payment source for a given Stripe mandate
 *
 * @param mandateId
 * @returns The payment source
 */
export async function manadateToSource(
  mandateId: string
): Promise<PaymentSource | undefined> {
  const method = await stripe.paymentMethods.retrieve(mandateId);

  if (method.type === 'card' && method.card) {
    return {
      method: PaymentMethod.StripeCard,
      isLink: false,
      last4: method.card.last4,
      expiryMonth: method.card.exp_month,
      expiryYear: method.card.exp_year,
    };
  } else if (method.type === 'sepa_debit' && method.sepa_debit) {
    return {
      method: PaymentMethod.StripeSEPA,
      country: method.sepa_debit.country || '',
      bankCode: method.sepa_debit.bank_code || '',
      branchCode: method.sepa_debit.branch_code || '',
      last4: method.sepa_debit.last4 || '',
    };
  } else if (method.type === 'bacs_debit' && method.bacs_debit) {
    return {
      method: PaymentMethod.StripeBACS,
      sortCode: method.bacs_debit.sort_code || '',
      last4: method.bacs_debit.last4 || '',
    };
  } else if (method.type === 'paypal' && method.paypal) {
    return {
      method: PaymentMethod.StripePayPal,
      payerEmail: method.paypal.payer_email || '',
      payerId: method.paypal.payer_id || '',
    };
  } else if (method.type === 'link' && method.link) {
    return {
      method: PaymentMethod.StripeCard,
      isLink: true,
      email: method.link.email || '',
    };
  }
}

export function convertInvoiceToPayment(
  invoice: Stripe.Invoice
): Pick<
  Payment,
  'amount' | 'chargeDate' | 'description' | 'subscriptionId' | 'status' | 'type'
> {
  return {
    amount: invoice.total / 100,
    chargeDate: new Date(invoice.created * 1000),
    description: invoice.description || '',
    subscriptionId: invoice.subscription as string | null,
    status: invoice.status
      ? convertStatus(invoice.status)
      : PaymentStatus.Draft,
    type: getInvoiceType(invoice),
  };
}

/**
 * Convert a Stripe invoice status to a payment status.
 *
 * @param status The Stripe invoice status
 * @returns The payment status
 */
export function convertStatus(status: Stripe.Invoice.Status): PaymentStatus {
  switch (status) {
    case 'draft':
      return PaymentStatus.Draft;

    case 'open':
      return PaymentStatus.Pending;

    case 'paid':
      return PaymentStatus.Successful;

    case 'void':
      return PaymentStatus.Cancelled;

    case 'uncollectible':
      return PaymentStatus.Failed;
  }
}

/**
 * Get the payment type from a Stripe invoice.
 * @param invoice The Stripe invoice
 * @returns The payment type
 */
export function getInvoiceType(invoice: Stripe.Invoice): PaymentType {
  if (invoice.subscription) {
    switch (invoice.billing_reason) {
      case 'subscription':
      case 'subscription_create':
      case 'subscription_cycle':
        return PaymentType.Recurring;
      case 'subscription_update':
        return PaymentType.Prorated;
      default:
        return PaymentType.Unknown;
    }
  } else {
    return PaymentType.OneTime;
  }
}

export { Stripe };
