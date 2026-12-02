import {
  ActivityEventType,
  ApiHealthStatus,
  ContactContributionData,
  ContributionPeriod,
  ContributionType,
  MembershipStatus,
  PaymentMethod,
  PaymentSource,
} from '@beabee/beabee-common';

import { Not } from 'typeorm';

import { getRepository, runTransaction } from '#database';
import { CantUpdateContributionError } from '#errors/index';
import { log as mainLogger } from '#logging';
import {
  Contact,
  ContactContribution,
  ContactPaymentAccount,
  Payment,
} from '#models/index';
import {
  GCProvider,
  ManualProvider,
  PaymentProvider,
  StripeProvider,
} from '#providers/payment/index';
import ActivityService from '#services/ActivityService';
import ContactRoleService from '#services/ContactRoleService';
import EmailService from '#services/EmailService';
import NewsletterService from '#services/NewsletterService';
import {
  CompletedPaymentFlow,
  ManualContributionForm,
  PaymentFlowForm,
  UpdateContributionForm,
  UpdateContributionResult,
} from '#type/index';
import { PaymentProviderName } from '#type/payment-provider-name';
import {
  calcRenewalDate,
  getActualAmount,
  getPaymentProviderName,
} from '#utils/payment';

const log = mainLogger.child({ app: 'payment-service' });

const PaymentProviders = {
  [PaymentProviderName.Stripe]: StripeProvider,
  [PaymentProviderName.GoCardless]: GCProvider,
  [PaymentProviderName.Manual]: ManualProvider,
};

export function getMembershipStatus(contact: Contact): MembershipStatus {
  return contact.membership
    ? contact.membership.isActive
      ? contact.contribution.cancelledAt
        ? MembershipStatus.Expiring
        : MembershipStatus.Active
      : MembershipStatus.Expired
    : MembershipStatus.None;
}

class PaymentService {
  /**
   * Fetch a contact's contribution and attach it to the contact, so changes
   * made to it reach the contact too
   *
   * @param contact The contact
   * @returns The contribution
   */
  async getContribution(contact: Contact): Promise<ContactContribution> {
    const contribution = await getRepository(
      ContactContribution
    ).findOneByOrFail({
      contactId: contact.id,
    });
    contact.contribution = contribution;
    return contribution;
  }

  async getAccounts(contact: Contact): Promise<ContactPaymentAccount[]> {
    return await getRepository(ContactPaymentAccount).findBy({
      contactId: contact.id,
    });
  }

  /**
   * Find the contact whose contribution is collected by a subscription
   *
   * @param subscriptionId The provider's ID for the subscription
   * @returns The contact with their contribution
   */
  async getContactBySubscription(
    subscriptionId: string
  ): Promise<Contact | null> {
    return await getRepository(Contact).findOne({
      where: { contribution: { subscriptionId } },
      relations: { contribution: true },
    });
  }

  /**
   * Find the contact who holds an account with a provider
   *
   * @param provider The provider
   * @param key The account field to match
   * @param value The provider's ID for the customer or mandate
   * @returns The contact with their contribution
   */
  async getContactByAccount(
    provider: PaymentProviderName,
    key: 'customerId' | 'mandateId',
    value: string
  ): Promise<Contact | null> {
    const account = await getRepository(ContactPaymentAccount).findOne({
      where: { provider, [key]: value },
      relations: { contact: { contribution: true } },
    });
    return account?.contact || null;
  }

  async updateData(
    contact: Contact,
    updates: Partial<
      Pick<
        ContactContribution,
        | 'provider'
        | 'period'
        | 'monthlyAmount'
        | 'subscriptionId'
        | 'payFee'
        | 'nextAmount'
        | 'cancelledAt'
      >
    >
  ): Promise<void> {
    await getRepository(ContactContribution).update(contact.id, updates);
    if (contact.contribution) {
      Object.assign(contact.contribution, updates);
    }
  }

  /**
   * Update who collects a contact's contribution, its period or its amount,
   * and sync the change to the newsletter
   *
   * @param contact The contact
   * @param updates The updates to apply to the contribution
   */
  async updateContribution(
    contact: Contact,
    updates: Partial<
      Pick<ContactContribution, 'provider' | 'period' | 'monthlyAmount'>
    >
  ): Promise<void> {
    await this.updateData(contact, updates);
    await NewsletterService.upsertContact(contact);
  }

  /**
   * Set or replace a contact's manual contribution. A contribution that a
   * provider collects has to be cancelled first
   *
   * @param contact The contact
   * @param form The manual contribution
   */
  async setManualContribution(
    contact: Contact,
    form: ManualContributionForm
  ): Promise<void> {
    const contribution = await this.getContribution(contact);
    if (
      contribution.type === ContributionType.Automatic &&
      contribution.subscriptionId
    ) {
      throw new CantUpdateContributionError();
    }

    const hasAmount = !!form.period && !!form.monthlyAmount;

    // Nothing of a contribution a provider collected before applies any more
    await this.updateData(contact, {
      payFee: null,
      nextAmount: null,
      cancelledAt: null,
    });
    await this.updateContribution(contact, {
      provider: PaymentProviderName.Manual,
      period: hasAmount ? form.period! : null,
      monthlyAmount: hasAmount ? form.monthlyAmount! : null,
    });

    // Every manual contributor has a manual account, nobody else does
    await this.updateAccount(contact, PaymentProviderName.Manual, {
      mandateId: form.source || null,
      customerId: form.reference || null,
    });

    await ActivityService.addEvent({
      eventType: ActivityEventType.ContactContributionUpdated,
      targetId: contact.id,
      metadata: null,
    });
  }

  /**
   * Change the amount and period of a contact's manual contribution
   *
   * @param contact The contact
   * @param form The new amount and period
   */
  async updateManualContribution(
    contact: Contact,
    form: Pick<UpdateContributionForm, 'monthlyAmount' | 'period'>
  ): Promise<void> {
    const contribution = await this.getContribution(contact);
    if (contribution.type !== ContributionType.Manual) {
      throw new CantUpdateContributionError();
    }

    await this.updateContribution(contact, {
      period: form.period,
      monthlyAmount: form.monthlyAmount,
    });

    await ActivityService.addEvent({
      eventType: ActivityEventType.ContactContributionUpdated,
      targetId: contact.id,
      metadata: null,
    });
  }

  /**
   * Remove a contact's contribution along with a manual account. A
   * contribution that a provider collects has to be cancelled first
   *
   * @param contact The contact
   */
  async removeContribution(contact: Contact): Promise<void> {
    const contribution = await this.getContribution(contact);
    if (
      contribution.type === ContributionType.Automatic &&
      contribution.subscriptionId
    ) {
      throw new CantUpdateContributionError();
    }

    await this.updateData(contact, {
      payFee: null,
      nextAmount: null,
      cancelledAt: null,
    });
    await this.updateContribution(contact, {
      provider: null,
      period: null,
      monthlyAmount: null,
    });
    await this.deleteAccount(contact, PaymentProviderName.Manual);

    await ActivityService.addEvent({
      eventType: ActivityEventType.ContactContributionUpdated,
      targetId: contact.id,
      metadata: null,
    });
  }

  async updateAccount(
    contact: Contact,
    provider: PaymentProviderName,
    updates: Partial<Pick<ContactPaymentAccount, 'customerId' | 'mandateId'>>
  ): Promise<void> {
    await getRepository(ContactPaymentAccount).save({
      contactId: contact.id,
      provider,
      ...updates,
    });
  }

  /**
   * Make an account the one that holds the contact's payment method. Only one
   * account per contact can, so every other account loses its method first
   *
   * @param contact The contact
   * @param provider The provider of the account
   * @param method The kind of payment method
   * @param updates Other updates to apply to the account
   */
  async setAccountMethod(
    contact: Contact,
    provider: PaymentProviderName,
    method: PaymentMethod,
    updates: Partial<
      Pick<ContactPaymentAccount, 'customerId' | 'mandateId'>
    > = {}
  ): Promise<void> {
    await runTransaction(async (em) => {
      await em
        .getRepository(ContactPaymentAccount)
        .update(
          { contactId: contact.id, provider: Not(provider) },
          { method: null }
        );
      await em
        .getRepository(ContactPaymentAccount)
        .save({ contactId: contact.id, provider, method, ...updates });
    });
  }

  async deleteAccount(
    contact: Contact,
    provider: PaymentProviderName
  ): Promise<void> {
    await getRepository(ContactPaymentAccount).delete({
      contactId: contact.id,
      provider,
    });
  }

  /**
   * Get the provider that looks after a contact: the one that collects their
   * contribution, otherwise one that holds a saved payment method for them
   */
  private async currentProvider(
    contact: Contact,
    accounts?: ContactPaymentAccount[]
  ): Promise<PaymentProvider> {
    const contribution = await this.getContribution(contact);
    accounts ||= await this.getAccounts(contact);
    const name =
      contribution.provider ||
      accounts.find((a) => a.method)?.provider ||
      PaymentProviderName.Manual;

    return new PaymentProviders[name](
      contact,
      contribution,
      accounts.find((a) => a.provider === name) ||
        this.newAccount(contact, name)
    );
  }

  private newAccount(
    contact: Contact,
    provider: PaymentProviderName
  ): ContactPaymentAccount {
    return getRepository(ContactPaymentAccount).create({
      contactId: contact.id,
      provider,
      customerId: null,
      mandateId: null,
      method: null,
    });
  }

  async canProcessPaymentFlow(
    contact: Contact,
    form: PaymentFlowForm
  ): Promise<boolean> {
    const provider = await this.currentProvider(contact);
    const ret = await provider.canProcessPaymentFlow(form);
    log.info(
      `Contact ${contact.id} ${ret ? 'can' : 'cannot'} process payment flow`,
      { form }
    );
    return ret;
  }

  async processPaymentFlow(
    contact: Contact,
    flow: CompletedPaymentFlow
  ): Promise<UpdateContributionResult | undefined> {
    log.info('Process payment flow for contact ' + contact.id, {
      flow,
    });

    const accounts = await this.getAccounts(contact);
    const current = await this.currentProvider(contact, accounts);
    const contribution = contact.contribution;

    const newMethod = flow.params.paymentMethod;
    const newProvider = getPaymentProviderName(newMethod);
    const oldAccount = accounts.find((a) => a.method);
    const account =
      accounts.find((a) => a.provider === newProvider) ||
      (await getRepository(ContactPaymentAccount).save(
        this.newAccount(contact, newProvider)
      ));

    // If the saved payment method is changing then cancel the old one, except
    // in the case of one-time payments as the payment method won't be saved
    if (
      flow.form.action !== 'create-one-time-payment' &&
      oldAccount?.method !== newMethod
    ) {
      log.info('Changing payment method, cancelling previous contribution', {
        oldMethod: oldAccount?.method,
        newMethod,
      });
      // The saved payment method can be with another provider than the one
      // that collects the contribution, and is removed where it is
      const previous = oldAccount
        ? new PaymentProviders[oldAccount.provider](
            contact,
            contribution,
            oldAccount
          )
        : current;
      await previous.cancelContribution(false);

      // The old account stays as the contact's identity at that provider,
      // without its method
      await this.setAccountMethod(contact, newProvider, newMethod, {
        mandateId: null,
      });
      account.method = newMethod;
      account.mandateId = null;

      // Clear the old payment data, the new provider now collects a
      // contribution that a provider collected before
      await this.updateData(contact, {
        subscriptionId: null,
        payFee: null,
        nextAmount: null,
        cancelledAt: null,
        ...(contribution.type === ContributionType.Automatic && {
          provider: newProvider,
        }),
      });
    }

    const ret = await new PaymentProviders[newProvider](
      contact,
      contribution,
      account
    ).processPaymentFlow(flow as any); // TODO: improve type

    if (flow.form.action === 'start-contribution') {
      await this.handlePostContributionUpdate(contact);

      await ActivityService.addEvent({
        targetId: contact.id,
        eventType: ActivityEventType.ContactContributionStarted,
        // The client secret must not be stored
        metadata: ret
          ? {
              startNow: ret.startNow,
              expiryDate: ret.expiryDate,
              form: ret.form,
              subscriptionId: contribution.subscriptionId!,
            }
          : null,
      });
    }

    if (ret) {
      await this.recordContributionResult(contact, ret);
    }

    return ret;
  }

  async canUpdateContribution(
    contact: Contact,
    form: UpdateContributionForm
  ): Promise<boolean> {
    const provider = await this.currentProvider(contact);
    const ret = await provider.canUpdateContribution(form);
    log.info(
      `Contact ${contact.id} ${ret ? 'can' : 'cannot'} update contribution`
    );
    return ret;
  }

  async processUpdateContribution(
    contact: Contact,
    form: UpdateContributionForm
  ): Promise<UpdateContributionResult> {
    log.info('Update contribution for contact ' + contact.id);

    const provider = await this.currentProvider(contact);
    const contribution = contact.contribution;

    // Active members can't change from annual to monthly contributions at the
    // moment as the behaviour of the necessary proration is unclear (i.e. do
    // they get a refund for time not used, does it only change in the next
    // contribution period)
    if (
      contact.membership?.isActive &&
      contribution.period === ContributionPeriod.Annually &&
      form.period !== ContributionPeriod.Annually
    ) {
      throw new CantUpdateContributionError();
    }

    const ret = await provider.processUpdateContribution(form);

    await this.handlePostContributionUpdate(contact);

    await ActivityService.addEvent({
      eventType: ActivityEventType.ContactContributionUpdated,
      targetId: contact.id,
      // The client secret must not be stored
      metadata: {
        startNow: ret.startNow,
        expiryDate: ret.expiryDate,
        form: ret.form,
        subscriptionId: contribution.subscriptionId!,
      },
    });

    await this.recordContributionResult(contact, ret);

    return ret;
  }

  /**
   * Get what beabee itself stores about a contact's contribution, without
   * asking the payment provider
   *
   * @param contact The contact, with their contribution and roles loaded
   * @returns The contribution without its payment source
   */
  getStoredContributionInfo(
    contact: Contact
  ): Omit<ContactContributionData, 'paymentSource'> {
    const d = contact.contribution;
    const renewalDate = !d.cancelledAt && calcRenewalDate(contact);

    return {
      type: d.type,
      ...(d.amount !== null && { amount: d.amount }),
      ...(d.period !== null && { period: d.period }),
      ...(d.payFee !== null && { payFee: d.payFee }),
      ...(d.nextAmount &&
        d.period && {
          nextAmount: getActualAmount(d.nextAmount.monthly, d.period),
          ...(d.nextAmount.pending && { nextAmountPending: true }),
        }),
      ...(contact.membership?.dateExpires && {
        membershipExpiryDate: contact.membership.dateExpires,
      }),
      membershipStatus: getMembershipStatus(contact),
      ...(d.cancelledAt && { cancellationDate: d.cancelledAt }),
      ...(renewalDate && { renewalDate }),
    };
  }

  /**
   * Ask the payment provider how a contact pays
   *
   * @param contact The contact
   * @returns The payment source, if the contact has one
   */
  async getPaymentSource(contact: Contact): Promise<PaymentSource | undefined> {
    const provider = await this.currentProvider(contact);
    return (await provider.getContributionInfo()).paymentSource;
  }

  async getContributionInfo(
    contact: Contact
  ): Promise<ContactContributionData> {
    const provider = await this.currentProvider(contact);
    const { paymentSource } = await provider.getContributionInfo();

    return {
      ...this.getStoredContributionInfo(contact),
      ...(paymentSource && { paymentSource }),
    };
  }

  /**
   * Cancel a contact's contribution
   *
   * @param contact The contact
   * @param email The email to tell the contact with. Without one, neither the
   * contact nor the admins are told
   */
  async cancelContribution(
    contact: Contact,
    email?:
      | 'cancelled-contribution'
      | 'cancelled-contribution-no-survey'
      | 'cancelled-contribution-payment-failed'
  ): Promise<void> {
    log.info('Cancel contribution for contact ' + contact.id);
    const provider = await this.currentProvider(contact);
    // Keep subscription ID for activity feed event, the provider clears it
    const subscriptionId = contact.contribution.subscriptionId;
    await provider.cancelContribution(false);

    await this.updateData(contact, { cancelledAt: new Date() });

    await ActivityService.addEvent({
      eventType: ActivityEventType.ContactContributionCancelled,
      targetId: contact.id,
      metadata: { subscriptionId },
    });

    if (email) {
      await EmailService.sendTemplateToContact(email, contact);
      await EmailService.sendTemplateToAdmin('cancelled-member', { contact });
    }
  }

  async getPayments(contact: Contact): Promise<Payment[]> {
    return await getRepository(Payment).findBy({ contactId: contact.id });
  }

  async createContact(contact: Contact): Promise<void> {
    log.info('Create contribution for contact ' + contact.id);
    const contribution = getRepository(ContactContribution).create({
      contactId: contact.id,
      provider: null,
      period: null,
      monthlyAmount: null,
      subscriptionId: null,
      payFee: null,
      nextAmount: null,
      cancelledAt: null,
    });
    await getRepository(ContactContribution).save(contribution);
    contact.contribution = contribution;
  }

  async updateContact(
    contact: Contact,
    updates: Partial<Contact>
  ): Promise<void> {
    log.info('Update contact for contact ' + contact.id);
    const provider = await this.currentProvider(contact);
    await provider.updateContact(updates);
  }

  /**
   * Check the health of the payment integration. As it's rare for a single
   * instance to use both providers, the providers are combined into one
   * status: unhealthy if either is unhealthy, disabled if both are disabled,
   * otherwise healthy.
   * @returns The combined payment health status
   */
  async getHealthStatus(): Promise<ApiHealthStatus> {
    const statuses = [
      await StripeProvider.getHealthStatus(),
      await GCProvider.getHealthStatus(),
    ];

    if (statuses.includes(ApiHealthStatus.UNHEALTHY)) {
      return ApiHealthStatus.UNHEALTHY;
    }
    if (statuses.every((s) => s === ApiHealthStatus.DISABLED)) {
      return ApiHealthStatus.DISABLED;
    }
    return ApiHealthStatus.HEALTHY;
  }

  async fetchInvoiceUrl(paymentId: string): Promise<string | null> {
    log.info('Fetch invoice URL for payment ' + paymentId);

    if (paymentId.startsWith('in_')) {
      return await StripeProvider.fetchInvoiceUrl(paymentId);
    } else {
      // Currently only Stripe invoices are supported
      return null;
    }
  }

  /**
   * Permanently delete or disassociate all payment related data for a contact.
   * This will also cancel any active contributions
   *
   * @param contact The contact
   */
  async permanentlyDeleteContact(contact: Contact): Promise<void> {
    log.info('Permanently delete payment data for contact ' + contact.id);
    const provider = await this.currentProvider(contact);
    await provider.permanentlyDeleteContact();

    await runTransaction(async (em) => {
      await em
        .getRepository(ContactContribution)
        .delete({ contactId: contact.id });
      await em
        .getRepository(ContactPaymentAccount)
        .delete({ contactId: contact.id });
      await em
        .getRepository(Payment)
        .update({ contactId: contact.id }, { contactId: null });
    });
  }

  /**
   * Record a contribution a provider has started or changed: who collects
   * it, its period and amount, and the membership it pays for
   *
   * @param contact The contact
   * @param result What the provider did
   */
  private async recordContributionResult(
    contact: Contact,
    result: UpdateContributionResult
  ): Promise<void> {
    log.info('Updated contribution for ' + contact.id, result);

    const wasManual = contact.contribution.type === ContributionType.Manual;

    // The provider holding the saved payment method collects the contribution
    const account = (await this.getAccounts(contact)).find((a) => a.method);

    await this.updateContribution(contact, {
      ...(account && { provider: account.provider }),
      period: result.form.period,
      ...(result.startNow && { monthlyAmount: result.form.monthlyAmount }),
    });

    await ContactRoleService.extendContactRole(
      contact,
      'member',
      result.expiryDate
    );

    // If this contribution update was a conversion from manual to automatic then
    // the manual account goes and the user gets a confirmation email
    if (wasManual) {
      await this.deleteAccount(contact, PaymentProviderName.Manual);
      await EmailService.sendTemplateToContact('manual-to-automatic', contact);
    }
  }

  /**
   * Handle a contribution being started, restarted or just updated.  This
   * resets any cancellation status as the contribution is now assumed to be
   * active again
   *
   * @param contact The contact
   */
  private async handlePostContributionUpdate(contact: Contact) {
    await this.updateData(contact, { cancelledAt: null });
  }
}

export const paymentService = new PaymentService();
export default paymentService;
