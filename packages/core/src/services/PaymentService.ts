import {
  ActivityEventType,
  ApiHealthStatus,
  ContactContributionData,
  ContributionPeriod,
  MembershipStatus,
  PaymentFlowParams,
  PaymentMethod,
  PaymentSource,
} from '@beabee/beabee-common';

import { getRepository, runTransaction } from '#database';
import { CantUpdateContributionError } from '#errors/index';
import { log as mainLogger } from '#logging';
import { Contact, ContactContribution, Payment } from '#models/index';
import {
  GCProvider,
  ManualProvider,
  PaymentProvider,
  StripeProvider,
} from '#providers/payment/index';
import ActivityService from '#services/ActivityService';
import {
  CompletedPaymentFlow,
  PaymentFlowForm,
  PaymentFlowFormCreateOneTimePayment,
  UpdateContributionForm,
  UpdateContributionResult,
} from '#type/index';
import { calcRenewalDate, getActualAmount } from '#utils/payment';

const log = mainLogger.child({ app: 'payment-service' });

const PaymentProviders = {
  [PaymentMethod.StripeCard]: StripeProvider,
  [PaymentMethod.StripeSEPA]: StripeProvider,
  [PaymentMethod.StripeBACS]: StripeProvider,
  [PaymentMethod.StripePayPal]: StripeProvider,
  [PaymentMethod.StripeIdeal]: StripeProvider,
  [PaymentMethod.GoCardlessDirectDebit]: GCProvider,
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

type ProviderFn<T> = (
  p: PaymentProvider,
  data: ContactContribution
) => Promise<T>;

class PaymentService {
  async getContribution(contact: Contact): Promise<ContactContribution> {
    const contribution = await getRepository(
      ContactContribution
    ).findOneByOrFail({
      contactId: contact.id,
    });
    // No need to refetch contact, just add it in
    return { ...contribution, contact };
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
   * Find the contact who holds an account with a payment provider
   *
   * @param key The account field to match
   * @param value The provider's ID for the customer or mandate
   * @returns The contact
   */
  async getContactByAccount(
    key: 'customerId' | 'mandateId',
    value: string
  ): Promise<Contact | null> {
    return await getRepository(Contact).findOne({
      where: { contribution: { [key]: value } },
    });
  }

  async updateData(contact: Contact, updates: Partial<ContactContribution>) {
    await getRepository(ContactContribution).update(contact.id, updates);
  }

  private async provider(contact: Contact, fn: ProviderFn<void>): Promise<void>;
  private async provider<T>(contact: Contact, fn: ProviderFn<T>): Promise<T>;
  private async provider<T>(contact: Contact, fn: ProviderFn<T>): Promise<T> {
    return this.providerFromData(await this.getContribution(contact), fn);
  }

  private async providerFromData<T>(
    data: ContactContribution,
    fn: ProviderFn<T>
  ): Promise<T> {
    const Provider = data.method
      ? PaymentProviders[data.method]
      : ManualProvider;
    return await fn(new Provider(data), data);
  }

  async canProcessPaymentFlow(
    contact: Contact,
    form: PaymentFlowForm
  ): Promise<boolean> {
    const ret = await this.provider(contact, (p) =>
      p.canProcessPaymentFlow(form)
    );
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

    const contribution = await this.getContribution(contact);

    const newMethod = flow.params.paymentMethod;

    // If the saved payment method is changing then cancel the old one, except
    // in the case of one-time payments as the payment method won't be saved
    if (
      flow.form.action !== 'create-one-time-payment' &&
      contribution.method !== newMethod
    ) {
      log.info('Changing payment method, cancelling previous contribution', {
        oldMethod: contribution.method,
        newMethod,
      });
      await this.providerFromData(contribution, (p) =>
        p.cancelContribution(false)
      );

      // Clear the old payment data, set the new method
      Object.assign(contribution, {
        ...ContactContribution.empty,
        method: newMethod,
      });
      await getRepository(ContactContribution).save(contribution);
    }

    const ret = await new PaymentProviders[newMethod](
      contribution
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

    return ret;
  }

  async canUpdateContribution(
    contact: Contact,
    form: UpdateContributionForm
  ): Promise<boolean> {
    const ret = await this.provider(contact, (p) =>
      p.canUpdateContribution(form)
    );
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

    // Active members can't change from annual to monthly contributions at the
    // moment as the behaviour of the necessary proration is unclear (i.e. do
    // they get a refund for time not used, does it only change in the next
    // contribution period)
    if (
      contact.membership?.isActive &&
      contact.contributionPeriod === ContributionPeriod.Annually &&
      form.period !== ContributionPeriod.Annually
    ) {
      throw new CantUpdateContributionError();
    }

    const contribution = await this.getContribution(contact);
    const ret = await this.providerFromData(contribution, (p) =>
      p.processUpdateContribution(form)
    );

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
      type: contact.contributionType,
      ...(contact.contributionAmount !== null && {
        amount: contact.contributionAmount,
      }),
      ...(contact.contributionPeriod !== null && {
        period: contact.contributionPeriod,
      }),
      ...(d.payFee !== null && { payFee: d.payFee }),
      ...(d.nextAmount &&
        contact.contributionPeriod && {
          nextAmount: getActualAmount(
            d.nextAmount.monthly,
            contact.contributionPeriod
          ),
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
    return await this.provider(
      contact,
      async (p) => (await p.getContributionInfo()).paymentSource
    );
  }

  async getContributionInfo(
    contact: Contact
  ): Promise<ContactContributionData> {
    return await this.provider(contact, async (p, d) => {
      contact.contribution = d;
      const { paymentSource } = await p.getContributionInfo();

      return {
        ...this.getStoredContributionInfo(contact),
        ...(paymentSource && { paymentSource }),
      };
    });
  }

  async cancelContribution(
    contact: Contact,
    keepMandate = false
  ): Promise<void> {
    log.info('Cancel contribution for contact ' + contact.id);
    // Keep subscription ID for activity feed event, the provider clears it
    const subscriptionId = (await this.getContribution(contact)).subscriptionId;
    await this.provider(contact, (p) => p.cancelContribution(keepMandate));

    await getRepository(ContactContribution).update(
      { contactId: contact.id },
      { cancelledAt: new Date() }
    );

    await ActivityService.addEvent({
      eventType: ActivityEventType.ContactContributionCancelled,
      targetId: contact.id,
      metadata: { subscriptionId },
    });
  }

  async getPayments(contact: Contact): Promise<Payment[]> {
    return await getRepository(Payment).findBy({ contactId: contact.id });
  }

  async createContact(contact: Contact): Promise<void> {
    log.info('Create contribution for contact ' + contact.id);
    await getRepository(ContactContribution).save({ contact });
  }

  async updateContact(
    contact: Contact,
    updates: Partial<Contact>
  ): Promise<void> {
    log.info('Update contact for contact ' + contact.id);
    await this.provider(contact, (p) => p.updateContact(updates));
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
    await this.provider(contact, (p) => p.permanentlyDeleteContact());

    await runTransaction(async (em) => {
      await em
        .getRepository(ContactContribution)
        .delete({ contactId: contact.id });
      await em
        .getRepository(Payment)
        .update({ contactId: contact.id }, { contactId: null });
    });
  }

  /**
   * Handle a contribution being started, restarted or just updated.  This
   * resets any cancellation status as the contribution is now assumed to be
   * active again
   *
   * @param contact The contact
   */
  private async handlePostContributionUpdate(contact: Contact) {
    await getRepository(ContactContribution).update(
      { contactId: contact.id },
      { cancelledAt: null }
    );
  }
}

export const paymentService = new PaymentService();
export default paymentService;
