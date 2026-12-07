import {
  ContactContributionData,
  ContributionPeriod,
  PaymentInput,
  PaymentMethod,
} from '@beabee/beabee-common';

import { getRepository } from '#database';
import {
  Contact,
  ContactContribution,
  ContactPaymentAccount,
  PaymentFlow,
} from '#models/index';
import {
  CompletedPaymentFlow,
  PaymentFlowForm,
  PaymentReady,
  PaymentStart,
  UpdateContributionForm,
  UpdateContributionResult,
} from '#type/index';

/**
 * Abstract base class for payment providers that handle ongoing payment operations.
 * Implemented by specific providers (Stripe, GoCardless) to manage contributions.
 */
export abstract class PaymentProvider {
  protected readonly contribution: ContactContribution;
  protected readonly account: ContactPaymentAccount;
  protected readonly contact: Contact;
  protected readonly method: PaymentMethod;

  /**
   * @param contact The contact
   * @param contribution The contact's contribution
   * @param account The contact's account with this provider
   */
  constructor(
    contact: Contact,
    contribution: ContactContribution,
    account: ContactPaymentAccount
  ) {
    this.contact = contact;
    this.contribution = contribution;
    this.account = account;
    this.method = account.method as PaymentMethod;
  }

  /**
   * Updates the contribution and account data in the database. The account is
   * only updated, never created, so one removed in the meantime stays removed
   */
  protected async save(): Promise<void> {
    await getRepository(ContactContribution).update(this.contact.id, {
      subscriptionId: this.contribution.subscriptionId,
      payFee: this.contribution.payFee,
      nextAmount: this.contribution.nextAmount,
    });
    await getRepository(ContactPaymentAccount).update(
      { contactId: this.contact.id, provider: this.account.provider },
      { customerId: this.account.customerId, mandateId: this.account.mandateId }
    );
  }

  /**
   * Whether an update would move an active member from an annual to a monthly
   * contribution. That can't be done at the moment as the behaviour of the
   * necessary proration is unclear (i.e. do they get a refund for time not
   * used, does it only change in the next contribution period)
   * @param form - New contribution details
   * @returns Whether the update changes an annual contribution to a monthly one
   */
  protected changesAnnualToMonthly(form: UpdateContributionForm): boolean {
    return (
      !!this.contact.membership?.isActive &&
      this.contribution.period === ContributionPeriod.Annually &&
      form.period !== ContributionPeriod.Annually
    );
  }

  /**
   * Can the provider process the given payment flow at the moment. This can be used by
   * payment providers to block certain flows when the user is in a state where they can't
   * be processed.
   * @param form - The payment flow to be processed
   * @returns Whether the payment flow can be processed
   */
  abstract canProcessPaymentFlow(form: PaymentFlowForm): Promise<boolean>;

  /**
   * Process the payment flow and perform the necessary operations to complete it.
   * @param form - The payment flow to be processed
   */
  abstract processPaymentFlow(
    form: CompletedPaymentFlow
  ): Promise<UpdateContributionResult | undefined>;

  /**
   * Check that a payment can be started as its payment object says. Nothing
   * is stored for a payment before it has passed
   * @param form - What the payment is for
   * @param payment - How it is paid
   */
  async checkPayment(
    form: PaymentFlowForm,
    payment: PaymentInput
  ): Promise<void> {}

  /**
   * Start a payment, without changing what the contact pays with. A provider
   * that sends the member away to set the payment up answers with the
   * redirect, any other with what the payment runs on. A payment that is
   * declined throws and leaves nothing behind but the contact's customer at
   * the provider
   * @param form - What the payment is for
   * @param payment - How it is paid
   * @param flowId - The ID a payment is recognised by when the member returns
   * @returns How far the payment got
   */
  abstract startPayment(
    form: PaymentFlowForm,
    payment: PaymentInput,
    flowId: string
  ): Promise<PaymentStart>;

  /**
   * Pick up a payment the member returns from a redirect for. Only a provider
   * that redirects has one
   * @param flow - The payment as it was stored when the member was sent away
   * @returns What the payment runs on
   */
  async completePayment(
    flow: PaymentFlow<PaymentInput>
  ): Promise<PaymentReady> {
    throw new Error(`Payment flow ${flow.id} has no redirect to return from`);
  }

  /**
   * Carry out a payment: store what it runs on and do what it is for
   * @param form - What the payment is for
   * @param ready - What the payment runs on
   * @returns The contribution it started, if it is for one
   */
  abstract processPayment(
    form: PaymentFlowForm,
    ready: PaymentReady
  ): Promise<UpdateContributionResult | undefined>;

  /**
   * Remove at the provider what a payment was set up to run on, when the
   * payment did not go ahead. Only a provider that sets something up before
   * the payment is carried out has anything to remove
   * @param ready - What the payment was going to run on
   */
  async discardPayment(ready: PaymentReady): Promise<void> {}

  /**
   * Cancel a contribution that still waits for the authentication it was
   * started with, if the provider doesn't expire it itself
   * @returns Whether the contribution was cancelled
   */
  async cancelAbandonedContribution(): Promise<boolean> {
    return false;
  }

  /**
   * Cancel a one-time payment that still waits for the authentication it was
   * started with
   * @param paymentId - The provider's ID for the payment
   * @returns Whether the payment was cancelled
   */
  async cancelAbandonedPayment(paymentId: string): Promise<boolean> {
    return false;
  }

  /**
   * Checks if contribution updates are allowed. This can be used to block
   * contribution updates when the user is in a state where they can't be
   * processed (e.g. pending payments with GoCardless).
   * @param form - New contribution details
   * @returns Whether contribution updates are allowed
   */
  abstract canUpdateContribution(
    form: UpdateContributionForm
  ): Promise<boolean>;

  /**
   * Updates contribution details
   * @param form - New contribution form data
   * @returns Promise resolving to update result
   */
  abstract processUpdateContribution(
    form: UpdateContributionForm
  ): Promise<UpdateContributionResult>;

  /**
   * Gets current contribution information
   * @returns Promise resolving to partial contribution info
   */
  abstract getContributionInfo(): Promise<Partial<ContactContributionData>>;

  /**
   * Cancels an active contribution
   * @param keepMandate - Whether to keep payment mandate for future use
   */
  abstract cancelContribution(keepMandate: boolean): Promise<void>;

  /**
   * Updates contact information with payment provider
   * @param updates - Contact fields to update
   */
  abstract updateContact(updates: Partial<Contact>): Promise<void>;

  /**
   * Permanently deletes contact data from payment provider
   */
  abstract permanentlyDeleteContact(): Promise<void>;
}
