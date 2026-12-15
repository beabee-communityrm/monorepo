import {
  ActivityEventType,
  ApiHealthStatus,
  ContactContributionData,
  ContributionType,
  PaymentMethod,
  PaymentSource,
  getActualAmount,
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
  getMembershipStatus,
  getPaymentProviderName,
} from '#utils/payment';

const log = mainLogger.child({ app: 'payment-service' });

const PaymentProviders = {
  [PaymentProviderName.Stripe]: StripeProvider,
  [PaymentProviderName.GoCardless]: GCProvider,
  [PaymentProviderName.Manual]: ManualProvider,
};

class PaymentService {
  async getContribution(contact: Contact): Promise<ContactContribution> {
    return await getRepository(ContactContribution).findOneByOrFail({
      contactId: contact.id,
    });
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
   * @returns The contact
   */
  async getContactBySubscription(
    subscriptionId: string
  ): Promise<Contact | null> {
    return await getRepository(Contact).findOne({
      where: { contribution: { subscriptionId } },
    });
  }

  /**
   * Find the contact who holds an account with a provider
   *
   * @param provider The provider
   * @param key The account field to match
   * @param value The provider's ID for the customer or mandate
   * @returns The contact
   */
  async getContactByAccount(
    provider: PaymentProviderName,
    key: 'customerId' | 'mandateId',
    value: string
  ): Promise<Contact | null> {
    const account = await getRepository(ContactPaymentAccount).findOne({
      where: { provider, [key]: value },
      relations: { contact: true },
    });
    return account?.contact || null;
  }

  /**
   * Update a contact's contribution, in the database and on the given
   * object. A change to its type, period or amount is synced to the
   * newsletter, which shows them
   *
   * @param contact The contact
   * @param contribution The contact's contribution
   * @param updates The updates to apply to the contribution
   */
  async updateContribution(
    contact: Contact,
    contribution: ContactContribution,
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
    const { type, period, monthlyAmount } = contribution;

    await getRepository(ContactContribution).update(
      contribution.contactId,
      updates
    );
    Object.assign(contribution, updates);

    if (
      contribution.type !== type ||
      contribution.period !== period ||
      contribution.monthlyAmount !== monthlyAmount
    ) {
      await NewsletterService.upsertContact(contact);
    }
  }

  /**
   * Set or replace a contact's manual contribution. Whatever the contact had
   * before is released first
   *
   * @param contact The contact
   * @param form The manual contribution
   */
  async setManualContribution(
    contact: Contact,
    form: ManualContributionForm
  ): Promise<void> {
    log.info('Set manual contribution for contact ' + contact.id);

    const contribution = await this.getContribution(contact);
    const accounts = await this.getAccounts(contact);
    if (accounts.find((a) => a.method)?.method !== PaymentMethod.Manual) {
      await this.release(contact, contribution, accounts);
      await this.setAccountMethod(
        contact,
        PaymentProviderName.Manual,
        PaymentMethod.Manual
      );
    }

    const provider = new ManualProvider(
      contact,
      contribution,
      this.newAccount(contact, PaymentProviderName.Manual)
    );
    await provider.updatePaymentSource(form.source, form.reference);
    await this.updateWithProvider(
      contact,
      contribution,
      provider,
      PaymentProviderName.Manual,
      {
        monthlyAmount: form.monthlyAmount,
        period: form.period,
        payFee: false,
        prorate: false,
      }
    );
  }

  /**
   * Remove a contact's contribution, releasing whatever the contact had
   *
   * @param contact The contact
   */
  async removeContribution(contact: Contact): Promise<void> {
    log.info('Remove contribution for contact ' + contact.id);

    const contribution = await this.getContribution(contact);
    await this.release(contact, contribution, await this.getAccounts(contact), {
      provider: null,
      period: null,
      monthlyAmount: null,
    });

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
  private async currentProvider(contact: Contact): Promise<{
    provider: PaymentProvider;
    name: PaymentProviderName;
    contribution: ContactContribution;
    accounts: ContactPaymentAccount[];
  }> {
    const contribution = await this.getContribution(contact);
    const accounts = await this.getAccounts(contact);
    const name =
      contribution.provider ||
      accounts.find((a) => a.method)?.provider ||
      PaymentProviderName.Manual;

    const provider = this.providerFor(contact, contribution, accounts, name);
    return { provider, name, contribution, accounts };
  }

  /**
   * Get the provider of each account a contact has, whether or not it
   * collects their contribution
   */
  private async accountProviders(contact: Contact): Promise<PaymentProvider[]> {
    const contribution = await this.getContribution(contact);
    const accounts = await this.getAccounts(contact);
    return accounts.map((account) =>
      this.providerFor(contact, contribution, accounts, account.provider)
    );
  }

  /**
   * Get a contact's provider of the given name, with the account they have
   * there or a new one
   */
  async getProvider(
    contact: Contact,
    name: PaymentProviderName
  ): Promise<PaymentProvider> {
    return this.providerFor(
      contact,
      await this.getContribution(contact),
      await this.getAccounts(contact),
      name
    );
  }

  private providerFor(
    contact: Contact,
    contribution: ContactContribution,
    accounts: ContactPaymentAccount[],
    name: PaymentProviderName
  ): PaymentProvider {
    return new PaymentProviders[name](
      contact,
      contribution,
      accounts.find((a) => a.provider === name) ||
        this.newAccount(contact, name)
    );
  }

  /**
   * Whether a subscription pays for the contact's membership. With a
   * membership that has run out the subscription is failing
   */
  private isCollecting(
    contact: Contact,
    contribution: ContactContribution
  ): boolean {
    return !!contribution.subscriptionId && !!contact.membership?.isActive;
  }

  /**
   * Whether a payment flow replaces the kind of payment method the contact
   * has saved
   */
  private changesPaymentMethod(
    form: PaymentFlowForm,
    accounts: ContactPaymentAccount[],
    method: PaymentMethod
  ): boolean {
    return (
      form.action !== 'create-one-time-payment' &&
      accounts.find((a) => a.method)?.method !== method
    );
  }

  /**
   * Make the providers let go of a contact, so another one can take over.
   * The provider that collects the contribution and the one that holds the
   * payment method both remove what they hold, and what was kept on the
   * contribution for them is cleared. A subscription that pays for an active
   * membership is never cancelled this way, the contribution has to be
   * cancelled first. A failing one is cancelled
   *
   * @param contact The contact
   * @param contribution The contact's contribution
   * @param accounts The contact's accounts
   * @param updates Other updates to apply to the contribution
   */
  private async release(
    contact: Contact,
    contribution: ContactContribution,
    accounts: ContactPaymentAccount[],
    updates: Partial<
      Pick<ContactContribution, 'provider' | 'period' | 'monthlyAmount'>
    > = {}
  ): Promise<void> {
    if (this.isCollecting(contact, contribution)) {
      throw new CantUpdateContributionError();
    }

    // The collecting provider goes first, it is the one that knows the
    // subscription
    const names = new Set([
      ...(contribution.provider ? [contribution.provider] : []),
      ...accounts.filter((a) => a.method).map((a) => a.provider),
    ]);
    for (const name of names) {
      await this.providerFor(
        contact,
        contribution,
        accounts,
        name
      ).cancelContribution(false);
    }

    await this.updateContribution(contact, contribution, {
      subscriptionId: null,
      payFee: null,
      nextAmount: null,
      cancelledAt: null,
      ...updates,
    });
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

  /**
   * Check if a payment flow can be processed for a contact. The provider that
   * runs the flow is asked. One that replaces the kind of payment method is
   * refused while a subscription pays for the membership, and the provider
   * that is replaced is asked too
   *
   * @param contact The contact
   * @param form The payment flow
   * @param method The payment method of the flow
   */
  async canProcessPaymentFlow(
    contact: Contact,
    form: PaymentFlowForm,
    method: PaymentMethod
  ): Promise<boolean> {
    const {
      provider: current,
      name,
      contribution,
      accounts,
    } = await this.currentProvider(contact);
    const newName = getPaymentProviderName(method);
    const replaces = this.changesPaymentMethod(form, accounts, method);

    const ret =
      !(replaces && this.isCollecting(contact, contribution)) &&
      (await this.providerFor(
        contact,
        contribution,
        accounts,
        newName
      ).canProcessPaymentFlow(form)) &&
      (!replaces ||
        name === newName ||
        (await current.canProcessPaymentFlow(form)));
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

    return await this.applyPaymentFlow(
      contact,
      flow.form,
      flow.params.paymentMethod,
      (provider) => provider.processPaymentFlow(flow as any) // TODO: improve type
    );
  }

  /**
   * Apply a payment flow to a contact. What the contact had is released first
   * if the flow replaces the kind of payment method, then the provider carries
   * the flow out, and a contribution it starts is recorded
   *
   * @param contact The contact
   * @param form What the payment is for
   * @param newMethod The payment method it is paid with
   * @param process Has the provider carry out the flow
   * @returns The contribution the flow started, if it is for one
   */
  async applyPaymentFlow(
    contact: Contact,
    form: PaymentFlowForm,
    newMethod: PaymentMethod,
    process: (
      provider: PaymentProvider
    ) => Promise<UpdateContributionResult | undefined>
  ): Promise<UpdateContributionResult | undefined> {
    const contribution = await this.getContribution(contact);
    const accounts = await this.getAccounts(contact);

    const newProvider = getPaymentProviderName(newMethod);
    const account =
      accounts.find((a) => a.provider === newProvider) ||
      (await getRepository(ContactPaymentAccount).save(
        this.newAccount(contact, newProvider)
      ));

    // One-time payments don't save their payment method
    if (this.changesPaymentMethod(form, accounts, newMethod)) {
      log.info('Changing payment method, releasing the previous one');
      // The new provider now collects a contribution that a provider
      // collected before
      await this.release(contact, contribution, accounts, {
        ...(contribution.type === ContributionType.Automatic && {
          provider: newProvider,
        }),
      });

      // The old account stays as the contact's identity at that provider,
      // without its method
      await this.setAccountMethod(contact, newProvider, newMethod, {
        mandateId: null,
      });
      account.method = newMethod;
      account.mandateId = null;
    }

    const ret = await process(
      new PaymentProviders[newProvider](contact, contribution, account)
    );

    if (form.action === 'start-contribution') {
      await this.handlePostContributionUpdate(contact, contribution);

      await ActivityService.addEvent({
        targetId: contact.id,
        eventType: ActivityEventType.ContactContributionStarted,
        // The client secret must not be stored
        metadata: ret?.expiryDate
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
      await this.recordContributionResult(
        contact,
        contribution,
        newProvider,
        ret
      );
    }

    return ret;
  }

  async canUpdateContribution(
    contact: Contact,
    form: UpdateContributionForm
  ): Promise<boolean> {
    const { provider } = await this.currentProvider(contact);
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

    const { provider, name, contribution } =
      await this.currentProvider(contact);
    return await this.updateWithProvider(
      contact,
      contribution,
      provider,
      name,
      form
    );
  }

  /**
   * Have a provider set a contribution's amount and period, and record what
   * it did
   */
  private async updateWithProvider(
    contact: Contact,
    contribution: ContactContribution,
    provider: PaymentProvider,
    name: PaymentProviderName,
    form: UpdateContributionForm
  ): Promise<UpdateContributionResult> {
    const ret = await provider.processUpdateContribution(form);

    await this.handlePostContributionUpdate(contact, contribution);

    await ActivityService.addEvent({
      eventType: ActivityEventType.ContactContributionUpdated,
      targetId: contact.id,
      // The client secret must not be stored
      metadata: ret.expiryDate
        ? {
            startNow: ret.startNow,
            expiryDate: ret.expiryDate,
            form: ret.form,
            subscriptionId: contribution.subscriptionId!,
          }
        : null,
    });

    await this.recordContributionResult(contact, contribution, name, ret);

    return ret;
  }

  /**
   * Get what beabee itself stores about a contact's contribution, without
   * asking the payment provider
   *
   * @param contact The contact
   * @param contribution The contact's contribution
   * @returns The contribution without its payment source
   */
  getStoredContributionInfo(
    contact: Contact,
    contribution: ContactContribution
  ): Omit<ContactContributionData, 'paymentSource'> {
    const renewalDate =
      !contribution.cancelledAt && calcRenewalDate(contact, contribution);

    return {
      type: contribution.type,
      ...(contribution.amount !== null && { amount: contribution.amount }),
      ...(contribution.period !== null && { period: contribution.period }),
      ...(contribution.payFee !== null && { payFee: contribution.payFee }),
      ...(contribution.nextAmount &&
        contribution.period && {
          nextAmount: getActualAmount(
            contribution.nextAmount.monthly,
            contribution.period
          ),
          ...(contribution.nextAmount.pending && { nextAmountPending: true }),
        }),
      ...(contact.membership?.dateExpires && {
        membershipExpiryDate: contact.membership.dateExpires,
      }),
      membershipStatus: getMembershipStatus(contact, contribution),
      ...(contribution.cancelledAt && {
        cancellationDate: contribution.cancelledAt,
      }),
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
    const { provider } = await this.currentProvider(contact);
    return (await provider.getContributionInfo()).paymentSource;
  }

  async getContributionInfo(
    contact: Contact
  ): Promise<ContactContributionData> {
    const { provider, contribution } = await this.currentProvider(contact);
    const { paymentSource } = await provider.getContributionInfo();

    return {
      ...this.getStoredContributionInfo(contact, contribution),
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
    const { provider, contribution } = await this.currentProvider(contact);
    // Keep subscription ID for activity feed event, the provider clears it
    const subscriptionId = contribution.subscriptionId;
    await provider.cancelContribution(false);

    await this.updateContribution(contact, contribution, {
      cancelledAt: new Date(),
    });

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
    await getRepository(ContactContribution).save({
      contactId: contact.id,
      provider: null,
      period: null,
      monthlyAmount: null,
      subscriptionId: null,
      payFee: null,
      nextAmount: null,
      cancelledAt: null,
    });
  }

  async updateContact(
    contact: Contact,
    updates: Partial<Contact>
  ): Promise<void> {
    log.info('Update contact for contact ' + contact.id);
    for (const provider of await this.accountProviders(contact)) {
      await provider.updateContact(updates);
    }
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
    for (const provider of await this.accountProviders(contact)) {
      await provider.permanentlyDeleteContact();
    }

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
   * @param contribution The contact's contribution
   * @param provider The provider that did it, which now collects the
   * contribution
   * @param result What the provider did
   */
  private async recordContributionResult(
    contact: Contact,
    contribution: ContactContribution,
    provider: PaymentProviderName,
    result: UpdateContributionResult
  ): Promise<void> {
    log.info('Updated contribution for ' + contact.id, result);

    const wasManual = contribution.type === ContributionType.Manual;

    await this.updateContribution(contact, contribution, {
      provider,
      period: result.form.period,
      ...(result.startNow && { monthlyAmount: result.form.monthlyAmount }),
    });

    if (result.expiryDate) {
      await ContactRoleService.extendContactRole(
        contact,
        'member',
        result.expiryDate
      );
    }

    // If this contribution update was a conversion from manual to automatic then
    // the user gets a confirmation email
    if (wasManual && provider !== PaymentProviderName.Manual) {
      await EmailService.sendTemplateToContact('manual-to-automatic', contact);
    }
  }

  /**
   * Handle a contribution being started, restarted or just updated.  This
   * resets any cancellation status as the contribution is now assumed to be
   * active again
   *
   * @param contact The contact
   * @param contribution The contact's contribution
   */
  private async handlePostContributionUpdate(
    contact: Contact,
    contribution: ContactContribution
  ): Promise<void> {
    await this.updateContribution(contact, contribution, { cancelledAt: null });
  }
}

export const paymentService = new PaymentService();
export default paymentService;
