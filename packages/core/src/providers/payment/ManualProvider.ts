import {
  ContactContributionData,
  ContributionType,
  PaymentMethod,
} from '@beabee/beabee-common';

import { getRepository } from '#database';
import { Contact, ContactPaymentAccount } from '#models/index';
import { UpdateContributionForm, UpdateContributionResult } from '#type/index';

import { PaymentProvider } from './PaymentProvider.js';

/**
 * Implements PaymentProvider for manual contributions, which are paid outside
 * beabee. Its account holds where the contribution is paid from: the source
 * as the mandate and the reference as the customer
 */
export class ManualProvider extends PaymentProvider {
  /**
   * Checks if the payment flow can be processed. For manual payments this is
   * always true as there are no external constraints.
   * @returns Whether the payment flow can be processed
   */
  async canProcessPaymentFlow(): Promise<boolean> {
    return true;
  }

  /**
   * Process a payment flow. Currently not possible for manual payments
   */
  async processPaymentFlow(): Promise<UpdateContributionResult | undefined> {
    throw new Error('Payment flows are not supported for manual payments');
  }

  /**
   * Checks if contribution updates are allowed. A manual contribution can
   * always be updated as there are no external constraints, a contact without
   * a contribution has none to update.
   * @returns Whether contribution updates are allowed
   */
  async canUpdateContribution(): Promise<boolean> {
    return this.contribution.type === ContributionType.Manual;
  }

  /**
   * Updates contribution details. There is nothing to change outside beabee,
   * and a manual contribution doesn't extend the membership
   * @param form - New contribution form data
   * @returns The update, applied straight away
   */
  async processUpdateContribution(
    form: UpdateContributionForm
  ): Promise<UpdateContributionResult> {
    return { startNow: true, form };
  }

  /**
   * Store where the contribution is paid from
   * @param source - Where the payments come from
   * @param reference - The reference the payments carry
   */
  async updatePaymentSource(
    source: string | undefined,
    reference: string | undefined
  ): Promise<void> {
    this.account.mandateId = source || null;
    this.account.customerId = reference || null;
    await this.save();
  }

  /**
   * Gets current contribution information
   * @returns Where the contribution is paid from, if the contact has a manual
   * account
   */
  async getContributionInfo(): Promise<Partial<ContactContributionData>> {
    if (this.account.method !== PaymentMethod.Manual) {
      return {};
    }
    return {
      paymentSource: {
        method: PaymentMethod.Manual,
        ...(this.account.customerId && {
          reference: this.account.customerId,
        }),
        ...(this.account.mandateId && {
          source: this.account.mandateId,
        }),
      },
    };
  }

  /**
   * Cancels the contribution. There is nothing to cancel outside beabee, the
   * account goes unless where the contribution is paid from should be kept
   * @param keepMandate - Whether to keep the account
   */
  async cancelContribution(keepMandate: boolean): Promise<void> {
    if (!keepMandate) {
      await getRepository(ContactPaymentAccount).delete({
        contactId: this.account.contactId,
        provider: this.account.provider,
      });
    }
  }

  /**
   * No-op as manual payments don't have external contact data
   * @param updates - Contact fields to update
   */
  async updateContact(updates: Partial<Contact>): Promise<void> {}

  /**
   * No-op as manual payments don't store external data
   */
  async permanentlyDeleteContact(): Promise<void> {}
}

/** @deprecated Use named import ManualProvider instead */
export default ManualProvider;
