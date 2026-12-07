import {
  ActivityEventType,
  ApiHealthStatus,
  ContactContributionData,
  ContributionType,
  PaymentFlowParams,
  PaymentInput,
  PaymentMethod,
  PaymentSource,
} from '@beabee/beabee-common';

import { randomUUID } from 'node:crypto';
import { LessThan, Not } from 'typeorm';

import { getRepository, runTransaction } from '#database';
import {
  CantUpdateContributionError,
  NotFoundError,
  PaymentFailedError,
  TOKEN_USED_SUBCODE,
} from '#errors/index';
import { log as mainLogger } from '#logging';
import {
  Contact,
  ContactContribution,
  ContactPaymentAccount,
  Payment,
  PaymentFlow,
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
  PaymentFlowForm,
  PaymentOutcome,
  PaymentReady,
  UpdateContributionForm,
  UpdateContributionResult,
} from '#type/index';
import { PaymentProviderName } from '#type/payment-provider-name';
import { isDuplicateIndex } from '#utils/db';
import {
  calcRenewalDate,
  getActualAmount,
  getMembershipStatus,
  getPaymentProviderName,
  getTokenFlowId,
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

  /**
   * Whether a payment object may replace the contact's payment method: only
   * with a method of the provider that has their contribution. Changing
   * provider takes a new contribution, and without one there is no payment
   * method to replace
   */
  private canReplacePaymentMethod(
    form: PaymentFlowForm,
    contribution: ContactContribution,
    method: PaymentMethod
  ): boolean {
    return (
      form.action !== 'update-payment-method' ||
      contribution.provider === getPaymentProviderName(method)
    );
  }

  /**
   * Start a payment for a contact: a contribution, a one-time payment or a
   * new payment method, paid as the payment object says. A provider that
   * sends the member away first has the payment completed when they return,
   * and a payment method that waits for the member's authentication replaces
   * nothing until completeAuthenticatedPayment hears of it. A token starts one
   * payment only
   *
   * @param contact The contact
   * @param form What the payment is for
   * @param payment How it is paid
   * @returns How the payment went
   */
  async startPayment(
    contact: Contact,
    form: PaymentFlowForm,
    payment: PaymentInput
  ): Promise<PaymentOutcome> {
    log.info('Start payment for contact ' + contact.id, { form });

    const contribution = await this.getContribution(contact);
    if (
      !this.canReplacePaymentMethod(form, contribution, payment.method) ||
      !(await this.canProcessPaymentFlow(contact, form, payment.method))
    ) {
      throw new CantUpdateContributionError();
    }

    const name = getPaymentProviderName(payment.method);
    const provider = this.providerFor(
      contact,
      contribution,
      await this.getAccounts(contact),
      name
    );
    await provider.checkPayment(form, payment);

    const flows = getRepository<PaymentFlow<PaymentInput>>(PaymentFlow);
    const flowId =
      'token' in payment ? getTokenFlowId(payment.token) : randomUUID();
    // The flow of a token is stored before the payment starts. Its ID comes
    // from the token, so a second payment with the token ends here. The flow
    // is taken, as this request carries the payment out
    if ('token' in payment) {
      try {
        await flows.insert({
          id: flowId,
          paymentFlowId: payment.token,
          form,
          params: payment,
          processing: true,
        });
      } catch (err) {
        throw isDuplicateIndex(err, 'id')
          ? new PaymentFailedError(TOKEN_USED_SUBCODE)
          : err;
      }
    }

    const start = await provider.startPayment(form, payment, flowId);

    if (start.status === 'redirect') {
      await flows.save({
        id: flowId,
        paymentFlowId: start.id,
        form,
        params: payment,
      });
      return { status: 'redirect', redirectUrl: start.redirectUrl };
    }

    // A one-time payment changes nothing the contact has
    if (start.paymentId) {
      if (start.clientSecret) {
        // cancelAbandonedPayments finds the flow by the payment that waits
        // for the member
        await flows.update(flowId, { paymentFlowId: start.paymentId });
        return { status: 'requires-action', clientSecret: start.clientSecret };
      }
      return { status: 'done' };
    }

    // A new payment method that waits for the member replaces nothing yet.
    // The flow is let go, for completeAuthenticatedPayment to take
    if (start.clientSecret && !start.subscription) {
      await flows.update(flowId, { processing: false });
      return { status: 'requires-action', clientSecret: start.clientSecret };
    }

    const result = await this.carryOutPayment(
      contact,
      form,
      payment.method,
      provider,
      start
    );

    if (start.clientSecret && start.subscription) {
      // cancelAbandonedContributions finds the flow by the subscription this
      // payment started, which waits for the member
      await flows.update(flowId, { paymentFlowId: start.subscription.id });
      return { status: 'requires-action', clientSecret: start.clientSecret };
    }
    return { status: 'done', ...(result && { result }) };
  }

  /**
   * Carry out a payment whose new payment method the member authenticated
   * after the request that started it was answered. It is carried out as that
   * request would have done, once: the first call takes the flow. A
   * contribution that a subscription no longer pays for keeps its amount and
   * only gets the payment method
   *
   * @param contact The contact
   * @param flowId The ID of the payment's flow
   * @param ready The customer and the payment method the provider has set up
   * @returns Whether the flow is one a token started. If not, nothing was
   * done
   */
  async completeAuthenticatedPayment(
    contact: Contact,
    flowId: string,
    ready: PaymentReady
  ): Promise<boolean> {
    const flows =
      getRepository<PaymentFlow<PaymentFlowParams | PaymentInput>>(PaymentFlow);
    const flow = await flows.findOneBy({ id: flowId });
    const payment = flow?.params;
    if (!flow || !payment || !('token' in payment)) {
      return false;
    }

    // The request that started the payment holds the flow unless it left the
    // payment waiting, so a payment it carried out is not carried out again
    const res = await flows.update(
      { id: flow.id, processing: false },
      { processing: true }
    );
    if (res.affected === 0) {
      return true;
    }

    log.info('Complete authenticated payment for contact ' + contact.id, {
      form: flow.form,
    });

    const contribution = await this.getContribution(contact);
    const provider = this.providerFor(
      contact,
      contribution,
      await this.getAccounts(contact),
      getPaymentProviderName(payment.method)
    );

    // The contribution can have changed while the member was away
    let form = flow.form;
    if (
      form.action === 'start-contribution' &&
      !(
        this.isCollecting(contact, contribution) &&
        (await this.canProcessPaymentFlow(contact, form, payment.method))
      )
    ) {
      log.info(
        `No subscription pays for contact ${contact.id} any more, dropping the change to their contribution`,
        { form }
      );
      form = { action: 'update-payment-method' };
    }
    if (
      !this.canReplacePaymentMethod(form, contribution, payment.method) ||
      !(await this.canProcessPaymentFlow(contact, form, payment.method))
    ) {
      log.info(
        `Contact ${contact.id} can no longer replace their payment method, discarding the new one`
      );
      await provider.discardPayment(ready);
      return true;
    }

    await this.carryOutPayment(contact, form, payment.method, provider, ready);
    return true;
  }

  /**
   * Cancel the contributions whose start a member never authenticated and
   * that their provider doesn't expire itself, and tell the contacts. The
   * membership a contact already had is left as it is
   *
   * @param before When a start must have been made to count as abandoned
   */
  async cancelAbandonedContributions(before: Date): Promise<void> {
    const flows = await getRepository<
      PaymentFlow<PaymentFlowParams | PaymentInput>
    >(PaymentFlow).findBy({ date: LessThan(before) });

    for (const flow of flows) {
      // Only a flow that waited for authentication holds a subscription
      const contact =
        'token' in flow.params &&
        (await this.getContactBySubscription(flow.paymentFlowId));
      if (!contact) continue;

      const { provider } = await this.currentProvider(contact);
      if (await provider.cancelAbandonedContribution()) {
        log.info('Cancelled abandoned contribution for contact ' + contact.id);
        await EmailService.sendTemplateToContact(
          'contribution-didnt-start',
          contact
        );
      }
    }
  }

  /**
   * Cancel the one-time payments a member never authenticated, and tell the
   * contacts. A payment that was authenticated or has failed is left as it is
   *
   * @param before When a payment must have been started to count as abandoned
   */
  async cancelAbandonedPayments(before: Date): Promise<void> {
    const flows =
      getRepository<PaymentFlow<PaymentFlowParams | PaymentInput>>(PaymentFlow);

    for (const flow of await flows.findBy({ date: LessThan(before) })) {
      if (
        !('token' in flow.params) ||
        flow.form.action !== 'create-one-time-payment'
      ) {
        continue;
      }

      // Only a flow that waited for authentication holds a payment
      const payment = await getRepository(Payment).findOne({
        where: { id: flow.paymentFlowId },
        relations: { contact: true },
      });
      const contact = payment?.contact;
      if (!payment?.isPending || !contact) continue;

      const provider = this.providerFor(
        contact,
        await this.getContribution(contact),
        await this.getAccounts(contact),
        getPaymentProviderName(flow.params.method)
      );
      if (await provider.cancelAbandonedPayment(payment.id)) {
        log.info('Cancelled abandoned payment for contact ' + contact.id);
        await EmailService.sendTemplateToContact(
          'one-time-donation-failed',
          contact,
          { amount: payment.amount }
        );
        await flows.delete(flow.id);
      }
    }
  }

  /**
   * Complete a payment after the member has returned from the redirect its
   * provider sent them on
   *
   * @param contact The contact
   * @param paymentFlowId The provider's ID for the redirect
   * @returns How the payment went
   */
  async completePayment(
    contact: Contact,
    paymentFlowId: string
  ): Promise<PaymentOutcome> {
    const flows =
      getRepository<PaymentFlow<PaymentFlowParams | PaymentInput>>(PaymentFlow);
    const flow = await flows.findOneBy({ paymentFlowId });
    const payment = flow?.params;
    // A payment flow without a payment object wasn't started by startPayment,
    // and one with a token has no redirect to return from
    if (!flow || !payment || !('method' in payment) || 'token' in payment) {
      throw new NotFoundError();
    }

    // Only one request gets to complete a payment
    const res = await flows.update(
      { id: flow.id, processing: false },
      { processing: true }
    );
    if (res.affected === 0) {
      return { status: 'done' };
    }

    log.info('Complete payment for contact ' + contact.id, { form: flow.form });

    const contribution = await this.getContribution(contact);
    // The contribution can have changed while the member was away
    if (
      !this.canReplacePaymentMethod(flow.form, contribution, payment.method)
    ) {
      throw new CantUpdateContributionError();
    }

    const name = getPaymentProviderName(payment.method);
    const provider = this.providerFor(
      contact,
      contribution,
      await this.getAccounts(contact),
      name
    );
    const ready = await provider.completePayment({ ...flow, params: payment });

    try {
      if (
        !(await this.canProcessPaymentFlow(contact, flow.form, payment.method))
      ) {
        throw new CantUpdateContributionError();
      }

      const result = await this.processWithProvider(
        contact,
        flow.form,
        payment.method,
        (collector) => collector.processPayment(flow.form, ready)
      );
      return { status: 'done', ...(result && { result }) };
    } catch (err) {
      await this.discardUnusedPayment(
        contact,
        flow.form,
        provider,
        name,
        ready
      );
      throw err;
    }
  }

  /**
   * Have the provider carry out a payment it is ready for. What was set up
   * for the payment is removed again if that fails
   *
   * @param contact The contact
   * @param form What the payment is for
   * @param method The payment method it is paid with
   * @param provider The provider the payment was started with
   * @param ready What the payment runs on
   * @returns The contribution the payment started, if it is for one
   */
  private async carryOutPayment(
    contact: Contact,
    form: PaymentFlowForm,
    method: PaymentMethod,
    provider: PaymentProvider,
    ready: PaymentReady
  ): Promise<UpdateContributionResult | undefined> {
    try {
      return await this.processWithProvider(
        contact,
        form,
        method,
        (collector) => collector.processPayment(form, ready)
      );
    } catch (err) {
      await this.discardUnusedPayment(
        contact,
        form,
        provider,
        getPaymentProviderName(method),
        ready
      );
      throw err;
    }
  }

  /**
   * Remove what a member set up for a payment that then failed, unless the
   * contact pays with it now. A payment method whose contribution never
   * started would otherwise stay behind as one nobody asked to save
   *
   * @param contact The contact
   * @param form What the payment was for
   * @param provider The provider the member set the payment up with
   * @param name The name of that provider
   * @param ready What the payment was going to run on
   */
  private async discardUnusedPayment(
    contact: Contact,
    form: PaymentFlowForm,
    provider: PaymentProvider,
    name: PaymentProviderName,
    ready: PaymentReady
  ): Promise<void> {
    const account = await getRepository(ContactPaymentAccount).findOneBy({
      contactId: contact.id,
      provider: name,
    });
    const stored = !!ready.mandateId && account?.mandateId === ready.mandateId;
    const inUse =
      stored &&
      (form.action !== 'start-contribution' ||
        !!(await this.getContribution(contact)).subscriptionId);

    if (!inUse) {
      log.info('Discard unused payment for contact ' + contact.id);
      // Forget the mandate first, so the provider's webhook for its removal
      // finds nothing to cancel
      if (stored) {
        await this.updateAccount(contact, name, { mandateId: null });
      }
      await provider.discardPayment(ready);
    }
  }

  async processPaymentFlow(
    contact: Contact,
    flow: CompletedPaymentFlow
  ): Promise<UpdateContributionResult | undefined> {
    log.info('Process payment flow for contact ' + contact.id, {
      flow,
    });

    return await this.processWithProvider(
      contact,
      flow.form,
      flow.params.paymentMethod,
      (provider) => provider.processPaymentFlow(flow as any) // TODO: improve type
    );
  }

  /**
   * Have a provider carry out a payment for a contact. What the contact had
   * is released first if the payment replaces the kind of payment method,
   * and a contribution the payment starts is recorded
   *
   * @param contact The contact
   * @param form What the payment is for
   * @param newMethod The payment method it is paid with
   * @param process Has the provider carry out the payment
   * @returns The contribution the payment started, if it is for one
   */
  private async processWithProvider(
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
    const { provider } = await this.currentProvider(contact);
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
    const { provider } = await this.currentProvider(contact);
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
