import {
  ContactContributionData,
  ContributionPeriod,
  PaymentMethod,
} from '@beabee/beabee-common';

import { getRepository } from '#database';
import {
  Contact,
  ContactContribution,
  ContactPaymentAccount,
} from '#models/index';
import {
  CompletedPaymentFlow,
  PaymentFlowForm,
  UpdateContributionForm,
  UpdateContributionResult,
} from '#type/index';

/**
 * Abstract base class for payment providers that handle ongoing payment operations.
 * Implemented by specific providers (Stripe, GoCardless) to manage contributions.
 */
export abstract class PaymentProvider {
  // Public, like save(), only for the V2 flow providers. TODO: make all three
  // protected again when PaymentFlowService (V1) is removed and the V2 flow
  // providers move into the payment providers
  readonly contribution: ContactContribution;
  readonly account: ContactPaymentAccount;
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
   * only updated, never created, so one removed in the meantime stays removed.
   * Public only for the V2 flow providers, see contribution and account
   */
  async save(): Promise<void> {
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
