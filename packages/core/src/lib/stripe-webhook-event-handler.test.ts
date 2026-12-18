import { PaymentStatus } from '@beabee/beabee-common';

import Stripe from 'stripe';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { getRepository } from '../database.js';
import {
  Contact,
  ContactContribution,
  ContactPaymentAccount,
} from '../models/index.js';
import { StripeFlowProviderV2 } from '../providers/payment-flow/StripeFlowProviderV2.js';
import ActivityService from '../services/ActivityService.js';
import ContactRoleService from '../services/ContactRoleService.js';
import EmailService from '../services/EmailService.js';
import PaymentFlowServiceV2 from '../services/PaymentFlowServiceV2.js';
import PaymentService from '../services/PaymentService.js';
import { PaymentProviderName } from '../type/payment-provider-name.js';
import { StripeWebhookEventHandler } from './stripe-webhook-event-handler.js';
import { stripe } from './stripe.js';

vi.mock(import('../database.js'), async (importOriginal) => ({
  ...(await importOriginal()),
  getRepository: vi.fn(),
}));

const contact = Object.assign(new Contact(), { id: 'contact-1' });
const contribution = new ContactContribution();

function createContact(nextAmount: ContactContribution['nextAmount']): Contact {
  contribution.nextAmount = nextAmount;
  return contact;
}

function createSubscription(
  overrides: Partial<Stripe.Subscription>
): Stripe.Subscription {
  // The handler only reads the fields set here
  return {
    id: 'sub_1',
    status: 'active',
    pending_update: null,
    cancellation_details: null,
    items: { data: [{ price: { unit_amount: 12000 } }] },
    ...overrides,
  } as unknown as Stripe.Subscription;
}

function createEvent(
  type:
    | 'customer.subscription.updated'
    | 'customer.subscription.pending_update_expired'
    | 'customer.subscription.deleted',
  object: Stripe.Subscription,
  previous_attributes?: Partial<Stripe.Subscription>
): Stripe.Event {
  // Only the fields the handler dispatches on
  return {
    id: 'evt_1',
    type,
    data: { object, previous_attributes },
  } as Stripe.Event;
}

function createInvoiceFailedEvent(
  status: Stripe.PaymentIntent.Status,
  invoiceType?: string
): Stripe.Event {
  // Only the fields the handler reads. Without a type the invoice is a
  // subscription's
  return {
    id: 'evt_1',
    type: 'invoice.payment_failed',
    data: {
      object: {
        id: 'in_1',
        customer: 'cus_1',
        total: 2000,
        metadata: invoiceType ? { 'beabee-invoice-type': invoiceType } : {},
        payment_intent: { status, last_payment_error: null },
      },
    },
  } as unknown as Stripe.Event;
}

function createSetupIntentEvent(
  overrides: Partial<Stripe.SetupIntent>
): Stripe.Event {
  // Only the fields the handler reads
  return {
    id: 'evt_1',
    type: 'setup_intent.succeeded',
    data: {
      object: {
        id: 'seti_1',
        customer: 'cus_1',
        payment_method: 'pm_new',
        metadata: { 'beabee-setup-intent-type': 'replace-payment-method' },
        ...overrides,
      },
    },
  } as unknown as Stripe.Event;
}

describe('StripeWebhookEventHandler', () => {
  const cancelContribution = vi
    .spyOn(PaymentService, 'cancelContribution')
    .mockResolvedValue();
  const updateContribution = vi
    .spyOn(PaymentService, 'updateContribution')
    .mockResolvedValue();
  vi.spyOn(PaymentService, 'getContribution').mockResolvedValue(contribution);
  const getContactBySubscription = vi.spyOn(
    PaymentService,
    'getContactBySubscription'
  );
  const getContactByAccount = vi.spyOn(PaymentService, 'getContactByAccount');
  vi.spyOn(PaymentService, 'getAccounts').mockResolvedValue([
    Object.assign(new ContactPaymentAccount(), {
      provider: PaymentProviderName.Stripe,
    }),
  ]);
  const addEvent = vi.spyOn(ActivityService, 'addEvent').mockResolvedValue();
  const replacePaymentMethod = vi
    .spyOn(StripeFlowProviderV2.prototype, 'replacePaymentMethod')
    .mockResolvedValue();
  const completeAuthenticatedPaymentFlow = vi.spyOn(
    PaymentFlowServiceV2,
    'completeAuthenticatedPaymentFlow'
  );
  const completePaidPaymentFlow = vi
    .spyOn(PaymentFlowServiceV2, 'completePaidPaymentFlow')
    .mockResolvedValue();
  vi.spyOn(ContactRoleService, 'extendContactRole').mockResolvedValue();

  beforeEach(() => {
    vi.clearAllMocks();
  });

  describe('invoice.created', () => {
    it('leaves a payment that a later event already stored', async () => {
      const payment = { id: 'in_1', status: PaymentStatus.Successful };
      const save = vi.fn();
      // Only the methods the handler calls
      vi.mocked(getRepository).mockReturnValue({
        findOneBy: vi.fn().mockResolvedValue(payment),
        save,
      } as unknown as ReturnType<typeof getRepository>);

      await StripeWebhookEventHandler.handleEvent({
        id: 'evt_1',
        type: 'invoice.created',
        // Only the fields the handler reads
        data: { object: { id: 'in_1', status: 'draft', metadata: {} } },
      } as Stripe.Event);

      expect(save).not.toHaveBeenCalled();
      expect(payment.status).toBe(PaymentStatus.Successful);
    });
  });

  describe('customer.subscription.deleted', () => {
    it('sends the payment failed email when Stripe cancelled for failed payments', async () => {
      getContactBySubscription.mockResolvedValue(createContact(null));

      await StripeWebhookEventHandler.handleEvent(
        createEvent(
          'customer.subscription.deleted',
          createSubscription({
            cancellation_details: {
              reason: 'payment_failed',
              comment: null,
              feedback: null,
            },
          })
        )
      );

      expect(cancelContribution).toHaveBeenCalledWith(
        contact,
        'cancelled-contribution-payment-failed'
      );
    });

    it('sends the cancelled email for any other cancellation', async () => {
      getContactBySubscription.mockResolvedValue(createContact(null));

      await StripeWebhookEventHandler.handleEvent(
        createEvent(
          'customer.subscription.deleted',
          createSubscription({
            cancellation_details: {
              reason: 'cancellation_requested',
              comment: null,
              feedback: null,
            },
          })
        )
      );

      expect(cancelContribution).toHaveBeenCalledWith(
        contact,
        'cancelled-contribution'
      );
    });
  });

  describe('customer.subscription.updated', () => {
    const pendingUpdate = {
      expires_at: 0,
    } as Stripe.Subscription.PendingUpdate;

    it('activates the next amount when a pending update was applied', async () => {
      getContactBySubscription.mockResolvedValue(
        createContact({ chargeable: 18000, monthly: 15, pending: true })
      );

      await StripeWebhookEventHandler.handleEvent(
        createEvent(
          'customer.subscription.updated',
          createSubscription({
            items: { data: [{ price: { unit_amount: 18000 } }] } as never,
          }),
          { pending_update: pendingUpdate }
        )
      );

      expect(updateContribution).toHaveBeenCalledWith(contact, contribution, {
        monthlyAmount: 15,
        nextAmount: null,
      });
    });

    it('clears the next amount when a pending update expired unpaid', async () => {
      getContactBySubscription.mockResolvedValue(
        createContact({ chargeable: 18000, monthly: 15, pending: true })
      );

      await StripeWebhookEventHandler.handleEvent(
        createEvent('customer.subscription.updated', createSubscription({}), {
          pending_update: pendingUpdate,
        })
      );

      expect(updateContribution).toHaveBeenCalledWith(contact, contribution, {
        nextAmount: null,
      });
    });

    it('keeps a scheduled next amount when a pending update expired', async () => {
      getContactBySubscription.mockResolvedValue(
        createContact({ chargeable: 18000, monthly: 15 })
      );

      await StripeWebhookEventHandler.handleEvent(
        createEvent('customer.subscription.updated', createSubscription({}), {
          pending_update: pendingUpdate,
        })
      );

      expect(updateContribution).not.toHaveBeenCalled();
    });

    it('ignores an update that is still pending', async () => {
      getContactBySubscription.mockResolvedValue(
        createContact({ chargeable: 18000, monthly: 15 })
      );

      await StripeWebhookEventHandler.handleEvent(
        createEvent(
          'customer.subscription.updated',
          createSubscription({ pending_update: pendingUpdate }),
          { pending_update: null }
        )
      );

      expect(updateContribution).not.toHaveBeenCalled();
    });
  });

  describe('customer.subscription.pending_update_expired', () => {
    it('clears a pending next amount', async () => {
      getContactBySubscription.mockResolvedValue(
        createContact({ chargeable: 18000, monthly: 15, pending: true })
      );

      await StripeWebhookEventHandler.handleEvent(
        createEvent(
          'customer.subscription.pending_update_expired',
          createSubscription({})
        )
      );

      expect(updateContribution).toHaveBeenCalledWith(contact, contribution, {
        nextAmount: null,
      });
    });

    it('keeps a next amount scheduled for the renewal', async () => {
      getContactBySubscription.mockResolvedValue(
        createContact({ chargeable: 18000, monthly: 15 })
      );

      await StripeWebhookEventHandler.handleEvent(
        createEvent(
          'customer.subscription.pending_update_expired',
          createSubscription({})
        )
      );

      expect(updateContribution).not.toHaveBeenCalled();
    });

    it('ignores a subscription that is not ours', async () => {
      getContactBySubscription.mockResolvedValue(null);

      await StripeWebhookEventHandler.handleEvent(
        createEvent(
          'customer.subscription.pending_update_expired',
          createSubscription({})
        )
      );

      expect(updateContribution).not.toHaveBeenCalled();
    });
  });

  describe('invoice.payment_failed', () => {
    it('records a payment that failed', async () => {
      getContactByAccount.mockResolvedValue(contact);

      await StripeWebhookEventHandler.handleEvent(
        createInvoiceFailedEvent('requires_payment_method')
      );

      expect(addEvent).toHaveBeenCalledOnce();
    });

    it('ignores a payment that waits for authentication', async () => {
      getContactByAccount.mockResolvedValue(contact);

      await StripeWebhookEventHandler.handleEvent(
        createInvoiceFailedEvent('requires_action')
      );

      expect(addEvent).not.toHaveBeenCalled();
    });

    it('ignores a payment that was made since', async () => {
      getContactByAccount.mockResolvedValue(contact);

      await StripeWebhookEventHandler.handleEvent(
        createInvoiceFailedEvent('succeeded')
      );

      expect(addEvent).not.toHaveBeenCalled();
    });

    describe('of a one-time payment', () => {
      // The handler reads only the status of the invoice it retrieves, and
      // nothing of the one it settles
      vi.spyOn(stripe.invoices, 'retrieve').mockResolvedValue({
        status: 'open',
      } as Stripe.Response<Stripe.Invoice>);
      const markUncollectible = vi
        .spyOn(stripe.invoices, 'markUncollectible')
        .mockResolvedValue({} as Stripe.Response<Stripe.Invoice>);
      const sendTemplateToContact = vi
        .spyOn(EmailService, 'sendTemplateToContact')
        .mockResolvedValue();

      it('fails one that charges a saved payment method and waits for authentication', async () => {
        getContactByAccount.mockResolvedValue(contact);

        await StripeWebhookEventHandler.handleEvent(
          createInvoiceFailedEvent(
            'requires_action',
            'one-time-payment-detach-mandate'
          )
        );

        expect(markUncollectible).toHaveBeenCalledWith('in_1');
        expect(sendTemplateToContact).toHaveBeenCalledWith(
          'one-time-donation-failed',
          contact,
          { amount: 20 }
        );
      });

      it('ignores one that a token pays and that waits for authentication', async () => {
        getContactByAccount.mockResolvedValue(contact);

        await StripeWebhookEventHandler.handleEvent(
          createInvoiceFailedEvent('requires_action', 'one-time-payment')
        );

        expect(addEvent).not.toHaveBeenCalled();
        expect(markUncollectible).not.toHaveBeenCalled();
      });

      it('fails one that a token pays without an email', async () => {
        getContactByAccount.mockResolvedValue(contact);

        await StripeWebhookEventHandler.handleEvent(
          createInvoiceFailedEvent(
            'requires_payment_method',
            'one-time-payment'
          )
        );

        expect(addEvent).toHaveBeenCalledOnce();
        expect(markUncollectible).toHaveBeenCalledWith('in_1');
        expect(sendTemplateToContact).not.toHaveBeenCalled();
      });
    });
  });

  describe('invoice.paid for a subscription that names a payment flow', () => {
    // Only the fields the handler reads
    const event = {
      id: 'evt_1',
      type: 'invoice.paid',
      data: {
        object: {
          id: 'in_1',
          customer: 'cus_1',
          subscription: 'sub_paid',
          subscription_details: {
            metadata: { 'beabee-payment-flow-id': 'flow-1' },
          },
          lines: {
            has_more: false,
            data: [
              { subscription: 'sub_paid', period: { end: 0 }, amount: 500 },
            ],
          },
        },
      },
    } as unknown as Stripe.Event;
    const retrieveSubscription = vi.spyOn(stripe.subscriptions, 'retrieve');

    function storeSubscription(status: Stripe.Subscription.Status) {
      retrieveSubscription.mockResolvedValue({
        id: 'sub_paid',
        status,
        default_payment_method: 'pm_paid',
        current_period_end: 86400,
      } as Stripe.Response<Stripe.Subscription>);
    }

    beforeEach(() => {
      getContactByAccount.mockResolvedValue(createContact(null));
      contribution.subscriptionId = null;
    });

    it('carries the flow out when the contact does not have the subscription', async () => {
      storeSubscription('active');

      await StripeWebhookEventHandler.handleEvent(event);

      expect(completePaidPaymentFlow).toHaveBeenCalledExactlyOnceWith(
        contact,
        'flow-1',
        {
          customerId: 'cus_1',
          mandateId: 'pm_paid',
          subscription: {
            id: 'sub_paid',
            periodEnd: new Date(86400 * 1000),
            isPaid: true,
          },
        }
      );
    });

    it('leaves a subscription the contact has', async () => {
      contribution.subscriptionId = 'sub_paid';

      await StripeWebhookEventHandler.handleEvent(event);

      expect(retrieveSubscription).not.toHaveBeenCalled();
      expect(completePaidPaymentFlow).not.toHaveBeenCalled();
    });

    it('leaves a subscription that was cancelled since', async () => {
      storeSubscription('canceled');

      await StripeWebhookEventHandler.handleEvent(event);

      expect(completePaidPaymentFlow).not.toHaveBeenCalled();
    });
  });

  describe('setup_intent.succeeded', () => {
    it('replaces the payment method with the one a marked setup intent set up', async () => {
      getContactByAccount.mockResolvedValue(contact);

      await StripeWebhookEventHandler.handleEvent(createSetupIntentEvent({}));

      expect(getContactByAccount).toHaveBeenCalledWith(
        PaymentProviderName.Stripe,
        'customerId',
        'cus_1'
      );
      expect(replacePaymentMethod).toHaveBeenCalledWith('pm_new');
      expect(completeAuthenticatedPaymentFlow).not.toHaveBeenCalled();
    });

    describe('with a payment flow', () => {
      const event = createSetupIntentEvent({
        metadata: {
          'beabee-setup-intent-type': 'replace-payment-method',
          'beabee-payment-flow-id': 'flow-1',
        },
      });

      it('leaves the payment to its flow', async () => {
        getContactByAccount.mockResolvedValue(contact);
        completeAuthenticatedPaymentFlow.mockResolvedValue(true);

        await StripeWebhookEventHandler.handleEvent(event);

        expect(
          completeAuthenticatedPaymentFlow
        ).toHaveBeenCalledExactlyOnceWith(contact, 'flow-1', {
          customerId: 'cus_1',
          mandateId: 'pm_new',
        });
        expect(replacePaymentMethod).not.toHaveBeenCalled();
      });

      it('replaces the payment method itself when the flow is gone', async () => {
        getContactByAccount.mockResolvedValue(contact);
        completeAuthenticatedPaymentFlow.mockResolvedValue(false);

        await StripeWebhookEventHandler.handleEvent(event);

        expect(replacePaymentMethod).toHaveBeenCalledWith('pm_new');
      });
    });

    it('ignores a setup intent without the marker', async () => {
      getContactByAccount.mockResolvedValue(contact);

      await StripeWebhookEventHandler.handleEvent(
        createSetupIntentEvent({ metadata: {} })
      );

      expect(getContactByAccount).not.toHaveBeenCalled();
      expect(replacePaymentMethod).not.toHaveBeenCalled();
    });

    it('ignores a marked setup intent of a customer that is not ours', async () => {
      getContactByAccount.mockResolvedValue(null);

      await StripeWebhookEventHandler.handleEvent(createSetupIntentEvent({}));

      expect(replacePaymentMethod).not.toHaveBeenCalled();
    });
  });
});
