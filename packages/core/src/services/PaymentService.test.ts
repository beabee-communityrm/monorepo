import {
  ActivityEventType,
  ContributionPeriod,
  PaymentMethod,
  PaymentStatus,
} from '@beabee/beabee-common';

import { beforeEach, describe, expect, it, vi } from 'vitest';

import {
  Contact,
  ContactContribution,
  ContactPaymentAccount,
  ContactRole,
  Payment,
} from '#models/index';
import { StripeProvider } from '#providers/payment/index';
import ActivityService from '#services/ActivityService';
import EmailService from '#services/EmailService';
import { PaymentFlowForm } from '#type/index';
import { PaymentProviderName } from '#type/payment-provider-name';

import PaymentService from './PaymentService.js';

// Stands in for the repository of every model
const flows = vi.hoisted(() => ({
  findOneBy: vi.fn(),
  findBy: vi.fn(),
  findOne: vi.fn(),
  update: vi.fn(),
  delete: vi.fn(),
}));

vi.mock('#database', async (importOriginal) => ({
  ...(await importOriginal<typeof import('#database')>()),
  getRepository: () => flows,
}));

const ready = { customerId: 'cus_1', mandateId: 'pm_new' };
const startForm: PaymentFlowForm = {
  action: 'start-contribution',
  period: ContributionPeriod.Monthly,
  monthlyAmount: 10,
  payFee: false,
};

function createContact(isMember: boolean): Contact {
  return Object.assign(new Contact(), {
    id: 'contact-1',
    roles: isMember
      ? [
          Object.assign(new ContactRole(), {
            type: 'member',
            dateAdded: new Date(0),
            dateExpires: null,
          }),
        ]
      : [],
  });
}

function createContribution(
  overrides: Partial<ContactContribution> = {}
): ContactContribution {
  return Object.assign(new ContactContribution(), {
    provider: PaymentProviderName.Stripe,
    subscriptionId: 'sub_1',
    ...overrides,
  });
}

describe('PaymentService.completeAuthenticatedPayment', () => {
  const getContribution = vi.spyOn(PaymentService, 'getContribution');
  vi.spyOn(PaymentService, 'getAccounts').mockResolvedValue([
    Object.assign(new ContactPaymentAccount(), {
      provider: PaymentProviderName.Stripe,
      method: PaymentMethod.StripeCard,
      customerId: 'cus_1',
      mandateId: 'pm_old',
    }),
  ]);
  vi.spyOn(PaymentService, 'canProcessPaymentFlow').mockResolvedValue(true);
  vi.spyOn(PaymentService, 'updateContribution').mockResolvedValue();
  const addEvent = vi.spyOn(ActivityService, 'addEvent').mockResolvedValue();
  const processPayment = vi
    .spyOn(StripeProvider.prototype, 'processPayment')
    .mockResolvedValue(undefined);
  const discardPayment = vi
    .spyOn(StripeProvider.prototype, 'discardPayment')
    .mockResolvedValue();

  function storeFlow(form: PaymentFlowForm, isFree = true) {
    flows.findOneBy.mockResolvedValue({
      id: 'flow-1',
      form,
      params: { method: PaymentMethod.StripeCard, token: 'ctoken_1' },
    });
    flows.update.mockResolvedValue({ affected: isFree ? 1 : 0 });
  }

  beforeEach(() => {
    vi.clearAllMocks();
    getContribution.mockResolvedValue(createContribution());
  });

  it('leaves a flow that no token started to the caller', async () => {
    flows.findOneBy.mockResolvedValue(null);

    expect(
      await PaymentService.completeAuthenticatedPayment(
        createContact(true),
        'flow-1',
        ready
      )
    ).toBe(false);
    expect(flows.update).not.toHaveBeenCalled();
    expect(processPayment).not.toHaveBeenCalled();
  });

  it('does nothing for a flow that is already taken', async () => {
    storeFlow(startForm, false);

    expect(
      await PaymentService.completeAuthenticatedPayment(
        createContact(true),
        'flow-1',
        ready
      )
    ).toBe(true);
    expect(processPayment).not.toHaveBeenCalled();
  });

  it('takes the flow and changes the contribution a subscription pays for', async () => {
    storeFlow(startForm);
    processPayment.mockResolvedValueOnce({
      form: { ...startForm, prorate: false },
      startNow: true,
    });

    expect(
      await PaymentService.completeAuthenticatedPayment(
        createContact(true),
        'flow-1',
        ready
      )
    ).toBe(true);
    expect(flows.update).toHaveBeenCalledWith(
      { id: 'flow-1', processing: false },
      { processing: true }
    );
    expect(processPayment).toHaveBeenCalledExactlyOnceWith(startForm, ready);
    expect(addEvent).toHaveBeenCalledWith(
      expect.objectContaining({
        eventType: ActivityEventType.ContactContributionStarted,
      })
    );
  });

  it('only replaces the payment method when no subscription pays any more', async () => {
    storeFlow(startForm);
    getContribution.mockResolvedValue(
      createContribution({ subscriptionId: null })
    );

    await PaymentService.completeAuthenticatedPayment(
      createContact(true),
      'flow-1',
      ready
    );

    expect(processPayment).toHaveBeenCalledExactlyOnceWith(
      { action: 'update-payment-method' },
      ready
    );
    expect(addEvent).not.toHaveBeenCalled();
  });

  it('only replaces the payment method for a flow that asked for that', async () => {
    storeFlow({ action: 'update-payment-method' });

    await PaymentService.completeAuthenticatedPayment(
      createContact(true),
      'flow-1',
      ready
    );

    expect(processPayment).toHaveBeenCalledExactlyOnceWith(
      { action: 'update-payment-method' },
      ready
    );
    expect(addEvent).not.toHaveBeenCalled();
  });

  it('discards the payment method when another provider has the contribution', async () => {
    storeFlow({ action: 'update-payment-method' });
    getContribution.mockResolvedValue(
      createContribution({ provider: PaymentProviderName.Manual })
    );

    await PaymentService.completeAuthenticatedPayment(
      createContact(true),
      'flow-1',
      ready
    );

    expect(discardPayment).toHaveBeenCalledWith(ready);
    expect(processPayment).not.toHaveBeenCalled();
  });
});

describe('PaymentService.cancelAbandonedPayments', () => {
  const contact = createContact(false);
  const oneTimeForm: PaymentFlowForm = {
    action: 'create-one-time-payment',
    amount: 20,
    payFee: false,
  };
  const token = { method: PaymentMethod.StripeCard, token: 'ctoken_1' };

  const cancelAbandonedPayment = vi.spyOn(
    StripeProvider.prototype,
    'cancelAbandonedPayment'
  );
  const sendTemplateToContact = vi
    .spyOn(EmailService, 'sendTemplateToContact')
    .mockResolvedValue();

  function storePayment(status: PaymentStatus) {
    flows.findOne.mockResolvedValue(
      Object.assign(new Payment(), { id: 'in_1', status, amount: 20, contact })
    );
  }

  beforeEach(() => {
    vi.clearAllMocks();
    vi.spyOn(PaymentService, 'getContribution').mockResolvedValue(
      createContribution()
    );
    vi.spyOn(PaymentService, 'getAccounts').mockResolvedValue([
      Object.assign(new ContactPaymentAccount(), {
        provider: PaymentProviderName.Stripe,
        customerId: 'cus_1',
      }),
    ]);
    flows.findBy.mockResolvedValue([
      { id: 'flow-1', paymentFlowId: 'in_1', form: oneTimeForm, params: token },
    ]);
  });

  it('cancels a payment that waits for authentication and tells the contact', async () => {
    storePayment(PaymentStatus.Pending);
    cancelAbandonedPayment.mockResolvedValue(true);

    await PaymentService.cancelAbandonedPayments(new Date());

    expect(flows.findOne).toHaveBeenCalledWith({
      where: { id: 'in_1' },
      relations: { contact: true },
    });
    expect(cancelAbandonedPayment).toHaveBeenCalledWith('in_1');
    expect(sendTemplateToContact).toHaveBeenCalledWith(
      'one-time-donation-failed',
      contact,
      { amount: 20 }
    );
    expect(flows.delete).toHaveBeenCalledWith('flow-1');
  });

  it('only looks at the flows of one-time payments a token pays', async () => {
    flows.findBy.mockResolvedValue([
      {
        id: 'flow-1',
        paymentFlowId: 'seti_1',
        form: oneTimeForm,
        params: { paymentMethod: PaymentMethod.StripeCard },
      },
      { id: 'flow-2', paymentFlowId: 'sub_1', form: startForm, params: token },
    ]);

    await PaymentService.cancelAbandonedPayments(new Date());

    expect(flows.findOne).not.toHaveBeenCalled();
    expect(cancelAbandonedPayment).not.toHaveBeenCalled();
  });

  it('leaves a flow without a pending payment alone', async () => {
    flows.findOne.mockResolvedValue(null);
    await PaymentService.cancelAbandonedPayments(new Date());

    storePayment(PaymentStatus.Failed);
    await PaymentService.cancelAbandonedPayments(new Date());

    expect(cancelAbandonedPayment).not.toHaveBeenCalled();
    expect(flows.delete).not.toHaveBeenCalled();
  });

  it('keeps the flow of a payment its provider does not cancel', async () => {
    storePayment(PaymentStatus.Pending);
    cancelAbandonedPayment.mockResolvedValue(false);

    await PaymentService.cancelAbandonedPayments(new Date());

    expect(sendTemplateToContact).not.toHaveBeenCalled();
    expect(flows.delete).not.toHaveBeenCalled();
  });
});
