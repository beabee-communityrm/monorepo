import { PaymentStatus } from '@beabee/beabee-common';

import Stripe from 'stripe';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { getRepository } from '../database.js';
import { Contact, ContactContribution } from '../models/index.js';
import ActivityService from '../services/ActivityService.js';
import ContactsService from '../services/ContactsService.js';
import EmailService from '../services/EmailService.js';
import PaymentService from '../services/PaymentService.js';
import { StripeWebhookEventHandler } from './stripe-webhook-event-handler.js';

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

describe('StripeWebhookEventHandler', () => {
  const cancelContactContribution = vi
    .spyOn(ContactsService, 'cancelContactContribution')
    .mockResolvedValue();
  const updateContact = vi
    .spyOn(ContactsService, 'updateContact')
    .mockResolvedValue();
  const updateData = vi.spyOn(PaymentService, 'updateData').mockResolvedValue();
  vi.spyOn(PaymentService, 'getContribution').mockResolvedValue(contribution);
  const getContactBySubscription = vi.spyOn(
    PaymentService,
    'getContactBySubscription'
  );

  beforeEach(() => {
    vi.clearAllMocks();
  });

  describe('invoice.created', () => {
    it('leaves a payment that a later event already stored', async () => {
      const payment = { id: 'in_1', status: PaymentStatus.Successful };
      const insert = vi.fn();
      const update = vi.fn();
      // Only the methods the handler calls
      vi.mocked(getRepository).mockReturnValue({
        findOneBy: vi.fn().mockResolvedValue(payment),
        insert,
        update,
      } as unknown as ReturnType<typeof getRepository>);

      await StripeWebhookEventHandler.handleEvent({
        id: 'evt_1',
        type: 'invoice.created',
        // Only the fields the handler reads
        data: { object: { id: 'in_1', status: 'draft', metadata: {} } },
      } as Stripe.Event);

      expect(insert).not.toHaveBeenCalled();
      expect(update).not.toHaveBeenCalled();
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

      expect(cancelContactContribution).toHaveBeenCalledWith(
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

      expect(cancelContactContribution).toHaveBeenCalledWith(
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

      expect(updateContact).toHaveBeenCalledWith(contact, {
        contributionMonthlyAmount: 15,
      });
      expect(updateData).toHaveBeenCalledWith(contact, { nextAmount: null });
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

      expect(updateContact).not.toHaveBeenCalled();
      expect(updateData).toHaveBeenCalledWith(contact, { nextAmount: null });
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

      expect(updateContact).not.toHaveBeenCalled();
      expect(updateData).not.toHaveBeenCalled();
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

      expect(updateContact).not.toHaveBeenCalled();
      expect(updateData).not.toHaveBeenCalled();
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

      expect(updateContact).not.toHaveBeenCalled();
      expect(updateData).toHaveBeenCalledWith(contact, { nextAmount: null });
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

      expect(updateData).not.toHaveBeenCalled();
    });

    it('ignores a subscription that is not ours', async () => {
      getContactBySubscription.mockResolvedValue(null);

      await StripeWebhookEventHandler.handleEvent(
        createEvent(
          'customer.subscription.pending_update_expired',
          createSubscription({})
        )
      );

      expect(updateData).not.toHaveBeenCalled();
    });
  });

  describe('invoice.paid', () => {
    const addEvent = vi.spyOn(ActivityService, 'addEvent').mockResolvedValue();
    const sendTemplateToContact = vi
      .spyOn(EmailService, 'sendTemplateToContact')
      .mockResolvedValue();

    /**
     * Handle the invoice.paid event of a one-time payment
     * @param affected How many payments the handler's update changes: 1 if
     * the stored payment was not successful yet, 0 if it was
     */
    async function handlePaidInvoice(affected: number): Promise<void> {
      vi.spyOn(PaymentService, 'getContactByAccount').mockResolvedValue(
        contact
      );
      // Only the methods the handler calls
      vi.mocked(getRepository).mockReturnValue({
        findOneBy: vi
          .fn()
          .mockResolvedValue({ id: 'in_1', createdAt: new Date() }),
        update: vi.fn().mockResolvedValue({ affected }),
      } as unknown as ReturnType<typeof getRepository>);

      await StripeWebhookEventHandler.handleEvent({
        id: 'evt_1',
        type: 'invoice.paid',
        data: {
          // Only the fields the handler reads
          object: {
            id: 'in_1',
            customer: 'cus_1',
            subscription: null,
            total: 1000,
            metadata: {
              'beabee-invoice-type': 'one-time-payment-detach-mandate',
            },
          },
        },
      } as unknown as Stripe.Event);
    }

    it('sends the email and adds the event when it makes the payment successful', async () => {
      await handlePaidInvoice(1);

      expect(sendTemplateToContact).toHaveBeenCalledWith(
        'one-time-donation',
        contact,
        { amount: 10 }
      );
      expect(addEvent).toHaveBeenCalledOnce();
    });

    it('does neither for a payment that is successful already', async () => {
      await handlePaidInvoice(0);

      expect(sendTemplateToContact).not.toHaveBeenCalled();
      expect(addEvent).not.toHaveBeenCalled();
    });
  });
});
