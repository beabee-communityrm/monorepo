import {
  ApiHealthStatus,
  ContactContributionData,
  ContributionPeriod,
  PaymentInput,
  PaymentMethod,
  PaymentSource,
} from '@beabee/beabee-common';

import type { Subscription } from 'gocardless-nodejs';
import moment from 'moment';

import config from '#config/config';
import { NoPaymentMethodError } from '#errors/index';
import gocardless, {
  createSubscription,
  hasPendingPayment,
  prorateSubscription,
  updateSubscription,
} from '#lib/gocardless';
import { log as mainLogger } from '#logging';
import { Contact, PaymentFlow } from '#models/index';
import {
  CompletedPaymentFlow,
  PaymentFlowForm,
  PaymentReady,
  PaymentStart,
  UpdateContributionForm,
  UpdateContributionResult,
} from '#type/index';
import { calcRenewalDate } from '#utils/payment';

import { PaymentProvider } from './PaymentProvider.js';

const log = mainLogger.child({ app: 'gc-payment-provider' });

/**
 * Implements PaymentProvider for GoCardless direct debit payments.
 * Handles ongoing payment operations for direct debit mandates.
 */
export class GCProvider extends PaymentProvider {
  async canProcessPaymentFlow(form: PaymentFlowForm): Promise<boolean> {
    switch (form.action) {
      case 'create-one-time-payment':
        return false;
      case 'update-payment-method':
        return await this.canChangeContribution(false, {
          monthlyAmount: 0,
          period: ContributionPeriod.Monthly,
          prorate: false,
          payFee: false,
        });
      case 'start-contribution':
        return await this.canChangeContribution(false, {
          ...form,
          prorate: true,
        });
      default:
        return false;
    }
  }

  async processPaymentFlow(
    flow: CompletedPaymentFlow
  ): Promise<UpdateContributionResult | undefined> {
    return await this.processPayment(flow.form, flow);
  }

  /**
   * Start a payment by sending the member to GoCardless to set up a mandate
   * @param form - What the payment is for
   * @param payment - The GoCardless payment object
   * @param flowId - The ID the redirect flow is tied to
   * @returns The redirect
   */
  async startPayment(
    form: PaymentFlowForm,
    payment: PaymentInput,
    flowId: string
  ): Promise<PaymentStart> {
    if (payment.method !== PaymentMethod.GoCardlessDirectDebit) {
      throw new Error(`${payment.method} is not a GoCardless payment`);
    }

    const redirectFlow = await gocardless.redirectFlows.create({
      session_token: flowId,
      success_redirect_url: payment.returnUrl,
    });
    log.info('Created redirect flow ' + redirectFlow.id);

    return {
      status: 'redirect',
      id: redirectFlow.id!,
      redirectUrl: redirectFlow.redirect_url!,
    };
  }

  /**
   * Pick up a payment after the member has set up the mandate
   * @param flow - The payment as it was stored when the member was sent away
   * @returns The customer and the mandate GoCardless created
   */
  async completePayment(
    flow: PaymentFlow<PaymentInput>
  ): Promise<PaymentReady> {
    const redirectFlow = await gocardless.redirectFlows.complete(
      flow.paymentFlowId,
      { session_token: flow.id }
    );
    log.info('Completed redirect flow ' + redirectFlow.id);

    return {
      customerId: redirectFlow.links!.customer!,
      mandateId: redirectFlow.links!.mandate!,
    };
  }

  /**
   * Carry out a payment: take over the mandate and start the contribution if
   * the payment is for one
   * @param form - What the payment is for
   * @param ready - The customer and the mandate
   * @returns The contribution it started
   */
  async processPayment(
    form: PaymentFlowForm,
    ready: PaymentReady
  ): Promise<UpdateContributionResult | undefined> {
    if (form.action === 'create-one-time-payment') {
      throw new Error('One-time payments are not supported with GoCardless');
    } else {
      await this.updatePaymentMethod(ready);
      if (form.action === 'start-contribution') {
        return await this.processUpdateContribution({
          ...form,
          prorate: false,
        });
      }
    }
  }

  /**
   * Cancel a mandate that was set up for a payment that did not go ahead
   * @param ready - The customer and the mandate
   */
  async discardPayment(ready: PaymentReady): Promise<void> {
    if (ready.mandateId) {
      log.info('Cancel unused mandate ' + ready.mandateId);
      await gocardless.mandates.cancel(ready.mandateId);
    }
  }

  /**
   * Checks if contribution updates are allowed
   * @param form - New payment details
   * @returns Whether contribution updates are allowed
   */
  async canUpdateContribution(form: UpdateContributionForm): Promise<boolean> {
    return (
      !this.changesAnnualToMonthly(form) &&
      (await this.canChangeContribution(true, form))
    );
  }

  /**
   * Updates contribution amount and schedule
   * @param form - New payment form data
   * @returns Promise resolving to update result
   */
  async processUpdateContribution(
    form: UpdateContributionForm
  ): Promise<UpdateContributionResult> {
    log.info('Update contribution for ' + this.contact.id, {
      userId: this.contact.id,
      form,
    });

    if (!this.account.mandateId) {
      throw new NoPaymentMethodError();
    }

    let subscription: Subscription | undefined;

    if (this.contribution.subscriptionId) {
      if (
        this.contact.membership?.isActive &&
        this.contribution.period === form.period
      ) {
        subscription = await updateSubscription(
          this.contribution.subscriptionId,
          form
        );
      } else {
        // Cancel failed subscriptions or when period is changing
        await this.cancelContribution(true);
      }
    }

    const renewalDate = calcRenewalDate(this.contact, this.contribution);
    let expiryDate;

    if (subscription) {
      expiryDate = subscription.upcoming_payments![0].charge_date;
    } else {
      log.info('Creating new subscription');
      subscription = await createSubscription(
        this.account.mandateId,
        form,
        renewalDate
      );
      // The second payment is the first renewal payment when you first create a subscription
      expiryDate = subscription.upcoming_payments![1].charge_date;
    }

    const startNow =
      !renewalDate ||
      (await prorateSubscription(
        this.account.mandateId,
        renewalDate,
        form,
        this.contribution.monthlyAmount || 0
      ));

    log.info('Activate contribution for ' + this.contact.id, {
      userId: this.contact.id,
      form,
      startNow,
      expiryDate,
    });

    this.contribution.subscriptionId = subscription.id!;
    this.contribution.payFee = form.payFee;
    this.contribution.nextAmount = startNow
      ? null
      : {
          monthly: form.monthlyAmount,
          chargeable: Number(subscription.amount),
        };

    await this.save();

    return { form, startNow, expiryDate: moment.utc(expiryDate).toDate() };
  }

  /**
   * Retrieves the payment source from the contact's mandate
   * @returns Promise resolving to partial contribution info
   */
  async getContributionInfo(): Promise<Partial<ContactContributionData>> {
    let paymentSource: PaymentSource | undefined;

    if (this.account.mandateId) {
      try {
        const mandate = await gocardless.mandates.get(this.account.mandateId);
        const bankAccount = await gocardless.customerBankAccounts.get(
          mandate.links!.customer_bank_account!
        );

        paymentSource = {
          method: PaymentMethod.GoCardlessDirectDebit,
          bankName: bankAccount.bank_name || '',
          accountHolderName: bankAccount.account_holder_name || '',
          accountNumberEnding: bankAccount.account_number_ending || '',
        };
      } catch (err: any) {
        // 404s can happen on dev as we don't use real mandate IDs
        if (!(config.dev && err.response && err.response.status === 404)) {
          throw err;
        }
      }
    }

    return { ...(paymentSource && { paymentSource }) };
  }

  /**
   * Cancels active subscription and optionally cancels mandate
   * @param keepMandate - Whether to keep mandate for future use
   */
  async cancelContribution(keepMandate: boolean): Promise<void> {
    log.info('Cancel subscription for ' + this.contact.id, { keepMandate });

    const subscriptionId = this.contribution.subscriptionId;
    const mandateId = this.account.mandateId;

    this.contribution.nextAmount = null;
    this.contribution.subscriptionId = null;
    if (!keepMandate) {
      this.account.mandateId = null;
    }
    // Save before cancelling to stop the webhook triggering a cancelled email
    await this.save();

    if (mandateId && !keepMandate) {
      await gocardless.mandates.cancel(mandateId);
    }
    if (subscriptionId) {
      await gocardless.subscriptions.cancel(subscriptionId);
    }
  }

  /**
   * Updates customer information with GoCardless
   * @param updates - Contact fields to update
   */
  async updateContact(updates: Partial<Contact>): Promise<void> {
    if (
      (updates.email || updates.firstname || updates.lastname) &&
      this.account.customerId
    ) {
      log.info('Update contact in GoCardless');
      await gocardless.customers.update(this.account.customerId, {
        ...(updates.email && { email: updates.email }),
        ...(updates.firstname && { given_name: updates.firstname }),
        ...(updates.lastname && { family_name: updates.lastname }),
      });
    }
  }

  /**
   * Permanently deletes customer data from GoCardless
   */
  async permanentlyDeleteContact(): Promise<void> {
    if (this.account.mandateId) {
      await gocardless.mandates.cancel(this.account.mandateId);
    }
    if (this.account.customerId) {
      await gocardless.customers.remove(this.account.customerId);
    }
  }

  /**
   * Updates payment method to a new mandate
   * @param ready - The customer and the new mandate
   */
  private async updatePaymentMethod(ready: PaymentReady): Promise<void> {
    log.info('Update payment source for ' + this.contact.id, {
      userId: this.contact.id,
      data: this.contribution,
      ready,
    });

    const hadSubscription = !!this.contribution.subscriptionId;
    const mandateId = this.account.mandateId;

    this.contribution.subscriptionId = null;
    this.account.customerId = ready.customerId;
    this.account.mandateId = ready.mandateId;

    // Save before cancelling to stop the webhook triggering a cancelled email
    await this.save();

    if (mandateId) {
      // This will also cancel the subscription
      await gocardless.mandates.cancel(mandateId);
    }

    if (
      hadSubscription &&
      this.contribution.period &&
      this.contribution.monthlyAmount
    ) {
      await this.processUpdateContribution({
        monthlyAmount: this.contribution.monthlyAmount,
        period: this.contribution.period,
        payFee: !!this.contribution.payFee,
        prorate: false,
      });
    }
  }

  /**
   * Checks if contribution changes are allowed based on mandate status
   * @param useExistingMandate - Whether to use existing mandate
   * @param form - New payment details
   * @returns Promise resolving to boolean indicating if changes are allowed
   *
   * @deprecated
   * Only used internally to avoid changing GoCardless processing behaviour.
   * Should be removed and actual logic implemented in canProcessPaymentFlow and
   * canUpdateContribution
   */
  private async canChangeContribution(
    useExistingMandate: boolean,
    form: UpdateContributionForm
  ): Promise<boolean> {
    // No payment method available
    if (useExistingMandate && !this.account.mandateId) {
      return false;
    }

    // Can always change contribution if there is no subscription
    if (!this.contribution.subscriptionId) {
      return true;
    }

    // Monthly contributors can update their contribution amount even if they have
    // pending payments, but they can't always change their period or mandate as this can
    // result in double charging
    return (
      (useExistingMandate &&
        this.contribution.period === 'monthly' &&
        form.period === 'monthly') ||
      !(
        this.account.mandateId &&
        (await hasPendingPayment(this.account.mandateId))
      )
    );
  }

  /**
   * Check the health of the GoCardless integration. As GoCardless is a
   * deprecated payment method, this is just a basic connectivity check that
   * lists a customer to verify the credentials work.
   * @returns DISABLED if GoCardless isn't configured, HEALTHY if the API is
   * reachable, UNHEALTHY otherwise
   */
  static async getHealthStatus(): Promise<ApiHealthStatus> {
    if (!config.gocardless.accessToken) {
      return ApiHealthStatus.DISABLED;
    }

    try {
      await gocardless.customers.list({ limit: 1 });
      return ApiHealthStatus.HEALTHY;
    } catch (err) {
      log.error('GoCardless health check failed', err);
      return ApiHealthStatus.UNHEALTHY;
    }
  }
}

/** @deprecated Use named import GCProvider instead */
export default GCProvider;
