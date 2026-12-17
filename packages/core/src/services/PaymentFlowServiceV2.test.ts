import {
  ActivityEventType,
  ContributionPeriod,
  PaymentMethod,
  PaymentStatus,
} from '@beabee/beabee-common';

import { QueryFailedError } from 'typeorm';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import {
  Contact,
  ContactContribution,
  ContactPaymentAccount,
  ContactRole,
  Payment,
  PaymentFlow,
} from '#models/index';
import {
  GCFlowProviderV2,
  StripeFlowProviderV2,
} from '#providers/payment-flow/index';
import ActivityService from '#services/ActivityService';
import EmailService from '#services/EmailService';
import PaymentService from '#services/PaymentService';
import { PaymentFlowForm } from '#type/index';
import { PaymentProviderName } from '#type/payment-provider-name';

import PaymentFlowServiceV2 from './PaymentFlowServiceV2.js';

// Stands in for the repository of every model
const flows = vi.hoisted(() => ({
  findOneBy: vi.fn(),
  findBy: vi.fn(),
  findOne: vi.fn(),
  insert: vi.fn(),
  update: vi.fn(),
  delete: vi.fn(),
}));

vi.mock('#database', async (importOriginal) => ({
  ...(await importOriginal<typeof import('#database')>()),
  getRepository: () => flows,
}));

const completedFlow = { customerId: 'cus_1', mandateId: 'pm_new' };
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

describe('PaymentFlowServiceV2.completeAuthenticatedPaymentFlow', () => {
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
  const processPaymentFlow = vi
    .spyOn(StripeFlowProviderV2.prototype, 'processPaymentFlow')
    .mockResolvedValue(undefined);
  const discardPaymentFlow = vi
    .spyOn(StripeFlowProviderV2.prototype, 'discardPaymentFlow')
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

  it('leaves a flow that is not a V2 flow to the caller', async () => {
    flows.findOneBy.mockResolvedValue(null);

    expect(
      await PaymentFlowServiceV2.completeAuthenticatedPaymentFlow(
        createContact(true),
        'flow-1',
        completedFlow
      )
    ).toBe(false);
    expect(flows.update).not.toHaveBeenCalled();
    expect(processPaymentFlow).not.toHaveBeenCalled();
  });

  it('does nothing for a flow that is already taken', async () => {
    storeFlow(startForm, false);

    expect(
      await PaymentFlowServiceV2.completeAuthenticatedPaymentFlow(
        createContact(true),
        'flow-1',
        completedFlow
      )
    ).toBe(true);
    expect(processPaymentFlow).not.toHaveBeenCalled();
  });

  it('takes the flow and changes the contribution a subscription pays for', async () => {
    storeFlow(startForm);
    processPaymentFlow.mockResolvedValueOnce({
      form: { ...startForm, prorate: false },
      startNow: true,
    });

    expect(
      await PaymentFlowServiceV2.completeAuthenticatedPaymentFlow(
        createContact(true),
        'flow-1',
        completedFlow
      )
    ).toBe(true);
    expect(flows.update).toHaveBeenCalledWith(
      { id: 'flow-1', processing: false },
      { processing: true }
    );
    expect(processPaymentFlow).toHaveBeenCalledExactlyOnceWith(
      startForm,
      completedFlow
    );
    expect(addEvent).toHaveBeenCalledWith(
      expect.objectContaining({
        eventType: ActivityEventType.ContactContributionStarted,
      })
    );
  });

  it('starts a contribution no subscription pays for yet while the membership is paid for', async () => {
    storeFlow(startForm);
    getContribution.mockResolvedValue(
      createContribution({ subscriptionId: null })
    );

    await PaymentFlowServiceV2.completeAuthenticatedPaymentFlow(
      createContact(true),
      'flow-1',
      completedFlow
    );

    expect(processPaymentFlow).toHaveBeenCalledExactlyOnceWith(
      startForm,
      completedFlow
    );
  });

  it('only replaces the payment method when the membership is no longer paid for', async () => {
    storeFlow(startForm);

    await PaymentFlowServiceV2.completeAuthenticatedPaymentFlow(
      createContact(false),
      'flow-1',
      completedFlow
    );

    expect(processPaymentFlow).toHaveBeenCalledExactlyOnceWith(
      { action: 'update-payment-method' },
      completedFlow
    );
    expect(addEvent).not.toHaveBeenCalled();
  });

  it('only replaces the payment method for a flow that asked for that', async () => {
    storeFlow({ action: 'update-payment-method' });

    await PaymentFlowServiceV2.completeAuthenticatedPaymentFlow(
      createContact(true),
      'flow-1',
      completedFlow
    );

    expect(processPaymentFlow).toHaveBeenCalledExactlyOnceWith(
      { action: 'update-payment-method' },
      completedFlow
    );
    expect(addEvent).not.toHaveBeenCalled();
  });

  it('discards the payment method when another provider has the contribution', async () => {
    storeFlow({ action: 'update-payment-method' });
    getContribution.mockResolvedValue(
      createContribution({ provider: PaymentProviderName.Manual })
    );

    await PaymentFlowServiceV2.completeAuthenticatedPaymentFlow(
      createContact(true),
      'flow-1',
      completedFlow
    );

    expect(discardPaymentFlow).toHaveBeenCalledWith(completedFlow);
    expect(processPaymentFlow).not.toHaveBeenCalled();
  });
});

describe('PaymentFlowServiceV2.cancelAbandonedPayments', () => {
  const contact = createContact(false);
  const oneTimeForm: PaymentFlowForm = {
    action: 'create-one-time-payment',
    amount: 20,
    payFee: false,
  };
  const params = { method: PaymentMethod.StripeCard, token: 'ctoken_1' };

  const cancelAbandonedPayment = vi.spyOn(
    StripeFlowProviderV2.prototype,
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
      { id: 'flow-1', paymentFlowId: 'in_1', form: oneTimeForm, params },
    ]);
  });

  it('cancels a payment that waits for authentication and tells the contact', async () => {
    storePayment(PaymentStatus.Pending);
    cancelAbandonedPayment.mockResolvedValue(true);

    await PaymentFlowServiceV2.cancelAbandonedPayments(new Date());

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

  it('only looks at the V2 flows of one-time payments that wait', async () => {
    flows.findBy.mockResolvedValue([
      {
        id: 'flow-1',
        paymentFlowId: 'seti_1',
        form: oneTimeForm,
        params: { paymentMethod: PaymentMethod.StripeCard },
      },
      { id: 'flow-2', paymentFlowId: 'sub_1', form: startForm, params },
      { id: 'flow-3', paymentFlowId: '', form: oneTimeForm, params },
    ]);

    await PaymentFlowServiceV2.cancelAbandonedPayments(new Date());

    expect(flows.findOne).not.toHaveBeenCalled();
    expect(cancelAbandonedPayment).not.toHaveBeenCalled();
  });

  it('leaves a flow without a pending payment alone', async () => {
    flows.findOne.mockResolvedValue(null);
    await PaymentFlowServiceV2.cancelAbandonedPayments(new Date());

    storePayment(PaymentStatus.Failed);
    await PaymentFlowServiceV2.cancelAbandonedPayments(new Date());

    expect(cancelAbandonedPayment).not.toHaveBeenCalled();
    expect(flows.delete).not.toHaveBeenCalled();
  });

  it('keeps the flow of a payment its provider does not cancel', async () => {
    storePayment(PaymentStatus.Pending);
    cancelAbandonedPayment.mockResolvedValue(false);

    await PaymentFlowServiceV2.cancelAbandonedPayments(new Date());

    expect(sendTemplateToContact).not.toHaveBeenCalled();
    expect(flows.delete).not.toHaveBeenCalled();
  });
});

describe('PaymentFlowServiceV2.completePaidPaymentFlow', () => {
  const getContribution = vi.spyOn(PaymentService, 'getContribution');
  const getAccounts = vi.spyOn(PaymentService, 'getAccounts');
  vi.spyOn(PaymentService, 'canProcessPaymentFlow').mockResolvedValue(true);
  vi.spyOn(PaymentService, 'updateContribution').mockResolvedValue();
  vi.spyOn(ActivityService, 'addEvent').mockResolvedValue();
  const processPaymentFlow = vi
    .spyOn(StripeFlowProviderV2.prototype, 'processPaymentFlow')
    .mockResolvedValue(undefined);
  const discardPaymentFlow = vi
    .spyOn(StripeFlowProviderV2.prototype, 'discardPaymentFlow')
    .mockResolvedValue();

  const paidFlow = {
    ...completedFlow,
    subscription: { id: 'sub_paid', periodEnd: new Date(0), isPaid: true },
  };

  function storeFlow(isGivenUp: boolean) {
    flows.findOneBy.mockResolvedValue({
      id: 'flow-1',
      form: startForm,
      params: { method: PaymentMethod.StripeCard, token: 'ctoken_1' },
    });
    flows.update.mockResolvedValue({ affected: isGivenUp ? 1 : 0 });
  }

  beforeEach(() => {
    vi.clearAllMocks();
    getContribution.mockResolvedValue(
      createContribution({ subscriptionId: null })
    );
    getAccounts.mockResolvedValue([
      Object.assign(new ContactPaymentAccount(), {
        provider: PaymentProviderName.Stripe,
        method: PaymentMethod.StripeCard,
        customerId: 'cus_1',
      }),
    ]);
  });

  it('carries out a flow whose request is over', async () => {
    storeFlow(true);

    await PaymentFlowServiceV2.completePaidPaymentFlow(
      createContact(false),
      'flow-1',
      paidFlow
    );

    expect(processPaymentFlow).toHaveBeenCalledExactlyOnceWith(
      startForm,
      paidFlow
    );
  });

  it('asks to be called again while the request can still be running', async () => {
    storeFlow(false);

    await expect(
      PaymentFlowServiceV2.completePaidPaymentFlow(
        createContact(false),
        'flow-1',
        paidFlow
      )
    ).rejects.toThrow('may still be carried out');
    expect(processPaymentFlow).not.toHaveBeenCalled();
  });

  it('removes the subscription when another one pays for the contact by now', async () => {
    storeFlow(true);
    getContribution.mockResolvedValue(createContribution());

    await PaymentFlowServiceV2.completePaidPaymentFlow(
      createContact(true),
      'flow-1',
      paidFlow
    );

    expect(discardPaymentFlow).toHaveBeenCalledExactlyOnceWith(paidFlow);
    expect(processPaymentFlow).not.toHaveBeenCalled();
  });

  it('keeps what the contact paid for when carrying it out fails', async () => {
    storeFlow(true);
    processPaymentFlow.mockRejectedValueOnce(new Error('failed'));

    await expect(
      PaymentFlowServiceV2.completePaidPaymentFlow(
        createContact(false),
        'flow-1',
        paidFlow
      )
    ).rejects.toThrow('failed');
    expect(discardPaymentFlow).not.toHaveBeenCalled();
  });
});

describe('PaymentFlowServiceV2 stored payment flows', () => {
  const canProcessPaymentFlow = vi.spyOn(
    PaymentService,
    'canProcessPaymentFlow'
  );
  const getContribution = vi.spyOn(PaymentService, 'getContribution');
  const getAccounts = vi.spyOn(PaymentService, 'getAccounts');
  vi.spyOn(PaymentService, 'updateContribution').mockResolvedValue();
  vi.spyOn(ActivityService, 'addEvent').mockResolvedValue();
  const checkPaymentFlow = vi.spyOn(StripeFlowProviderV2, 'checkPaymentFlow');
  const getContactData = vi.spyOn(StripeFlowProviderV2, 'getContactData');
  const setupPaymentFlow = vi.spyOn(
    StripeFlowProviderV2.prototype,
    'setupPaymentFlow'
  );
  const processPaymentFlow = vi
    .spyOn(StripeFlowProviderV2.prototype, 'processPaymentFlow')
    .mockResolvedValue(undefined);
  const redirectPaymentFlow = vi.spyOn(GCFlowProviderV2, 'redirectPaymentFlow');
  const completeRedirect = vi.spyOn(GCFlowProviderV2, 'completePaymentFlow');
  const getRedirectContactData = vi.spyOn(GCFlowProviderV2, 'getContactData');
  const processRedirectedFlow = vi
    .spyOn(GCFlowProviderV2.prototype, 'processPaymentFlow')
    .mockResolvedValue(undefined);
  const discardRedirectedFlow = vi
    .spyOn(GCFlowProviderV2.prototype, 'discardPaymentFlow')
    .mockResolvedValue();

  const params = { method: PaymentMethod.StripeCard, token: 'ctoken_1' };
  const redirectParams = {
    method: PaymentMethod.GoCardlessDirectDebit,
    returnUrl: 'https://example.com/join/complete',
  };
  const storedAt = new Date(Date.now() - 60 * 60 * 1000);
  const storedFlow = {
    id: 'flow-1',
    date: storedAt,
    paymentFlowId: '',
    form: startForm,
    params,
  };
  // A flow whose member was sent away has the provider's ID for the redirect
  const redirectedFlow = {
    ...storedFlow,
    paymentFlowId: 'RE1',
    params: redirectParams,
  };
  const mandate = { customerId: 'CU1', mandateId: 'MD1' };

  function storeFlow(flow: object, isFree: boolean) {
    flows.findOneBy.mockResolvedValue(flow);
    flows.update.mockResolvedValue({ affected: isFree ? 1 : 0 });
  }

  beforeEach(() => {
    vi.clearAllMocks();
    canProcessPaymentFlow.mockResolvedValue(true);
    checkPaymentFlow.mockResolvedValue();
    getContactData.mockResolvedValue({ vatNumber: 'DE1' });
    setupPaymentFlow.mockResolvedValue({
      status: 'complete',
      ...completedFlow,
    });
    redirectPaymentFlow.mockResolvedValue({
      status: 'redirect',
      id: 'RE1',
      redirectUrl: 'https://pay.example.com/RE1',
    });
    completeRedirect.mockResolvedValue(mandate);
    getRedirectContactData.mockResolvedValue({ firstname: 'Ada' });
    getContribution.mockResolvedValue(
      createContribution({ subscriptionId: null })
    );
    getAccounts.mockResolvedValue([
      Object.assign(new ContactPaymentAccount(), {
        provider: PaymentProviderName.Stripe,
        method: PaymentMethod.StripeCard,
        customerId: 'cus_1',
      }),
      Object.assign(new ContactPaymentAccount(), {
        provider: PaymentProviderName.GoCardless,
        method: PaymentMethod.GoCardlessDirectDebit,
      }),
    ]);
    flows.insert.mockResolvedValue({});
  });

  it('stores a checked flow for anyone to take', async () => {
    const { id, redirectUrl } = await PaymentFlowServiceV2.storePaymentFlow(
      startForm,
      params
    );

    expect(redirectUrl).toBeUndefined();
    expect(checkPaymentFlow).toHaveBeenCalledExactlyOnceWith(startForm, params);
    expect(flows.insert).toHaveBeenCalledExactlyOnceWith({
      id,
      paymentFlowId: '',
      form: startForm,
      params,
      processing: false,
    });
    expect(flows.update).not.toHaveBeenCalled();
    expect(setupPaymentFlow).not.toHaveBeenCalled();
  });

  it('gives params that start one flow only the same ID again', async () => {
    const first = await PaymentFlowServiceV2.storePaymentFlow(
      startForm,
      params
    );
    const second = await PaymentFlowServiceV2.storePaymentFlow(
      startForm,
      params
    );

    expect(first.id).toBe(second.id);
  });

  it('does not store a flow whose params have stored one before', async () => {
    flows.insert.mockRejectedValue(
      Object.assign(new QueryFailedError('', [], new Error()), {
        code: '23505',
        detail: 'Key (id)=(flow-1) already exists.',
      })
    );

    await expect(
      PaymentFlowServiceV2.storePaymentFlow(startForm, params)
    ).rejects.toMatchObject({ subCode: 'confirmation_token_used' });
  });

  it('stores the redirect of a provider that sends the member away', async () => {
    const { id, redirectUrl } = await PaymentFlowServiceV2.storePaymentFlow(
      startForm,
      redirectParams
    );

    expect(redirectUrl).toBe('https://pay.example.com/RE1');
    expect(redirectPaymentFlow).toHaveBeenCalledExactlyOnceWith(
      redirectParams,
      id
    );
    // The flow stays free for the signup to take when the member is back
    expect(flows.insert).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ id, processing: false })
    );
    expect(flows.update).toHaveBeenCalledExactlyOnceWith(id, {
      paymentFlowId: 'RE1',
    });
  });

  it('takes a stored flow with what its provider knows about the person', async () => {
    storeFlow(storedFlow, true);

    const takenFlow =
      await PaymentFlowServiceV2.takeStoredPaymentFlow('flow-1');

    expect(takenFlow).toEqual({
      flow: storedFlow,
      contactData: { vatNumber: 'DE1' },
    });
    // The flow counts as started now, for completePaidPaymentFlow
    const [, taken] = flows.update.mock.calls[0];
    expect(taken.processing).toBe(true);
    expect(taken.date.getTime()).toBeGreaterThan(storedAt.getTime());
    expect(completeRedirect).not.toHaveBeenCalled();
  });

  it('picks a taken flow up from the redirect its member returned from', async () => {
    storeFlow(redirectedFlow, true);

    const takenFlow =
      await PaymentFlowServiceV2.takeStoredPaymentFlow('flow-1');

    expect(takenFlow).toEqual({
      flow: redirectedFlow,
      completedFlow: mandate,
      contactData: { firstname: 'Ada' },
    });
    expect(getRedirectContactData).toHaveBeenCalledExactlyOnceWith(
      redirectedFlow,
      mandate
    );
  });

  it('gives a stored flow to the first call only', async () => {
    storeFlow(redirectedFlow, false);

    expect(
      await PaymentFlowServiceV2.takeStoredPaymentFlow('flow-1')
    ).toBeUndefined();
    expect(completeRedirect).not.toHaveBeenCalled();
  });

  it('does not take a flow of the other payment flow service', async () => {
    flows.findOneBy.mockResolvedValue({
      id: 'flow-1',
      form: startForm,
      params: { paymentMethod: PaymentMethod.StripeCard, completeUrl: '' },
    });

    await expect(
      PaymentFlowServiceV2.takeStoredPaymentFlow('flow-1')
    ).rejects.toThrow();
    expect(flows.update).not.toHaveBeenCalled();
  });

  it('starts a taken flow, checked against the time it was stored', async () => {
    const result = await PaymentFlowServiceV2.startTakenPaymentFlow(
      createContact(false),
      { flow: Object.assign(new PaymentFlow(), storedFlow), contactData: {} }
    );

    expect(result).toEqual({ status: 'done' });
    expect(checkPaymentFlow).toHaveBeenCalledExactlyOnceWith(
      startForm,
      params,
      storedAt
    );
    expect(setupPaymentFlow).toHaveBeenCalledExactlyOnceWith(
      startForm,
      params,
      'flow-1'
    );
    expect(processPaymentFlow).toHaveBeenCalledExactlyOnceWith(
      startForm,
      expect.objectContaining(completedFlow)
    );
  });

  it('sets nothing up for a contact who can no longer start the flow', async () => {
    canProcessPaymentFlow.mockResolvedValue(false);

    await expect(
      PaymentFlowServiceV2.startTakenPaymentFlow(createContact(false), {
        flow: Object.assign(new PaymentFlow(), storedFlow),
        contactData: {},
      })
    ).rejects.toThrow("Can't update contribution");
    expect(setupPaymentFlow).not.toHaveBeenCalled();
  });

  it('sets nothing up for a flow whose params are no longer good', async () => {
    checkPaymentFlow.mockRejectedValue(new Error('expired'));

    await expect(
      PaymentFlowServiceV2.startTakenPaymentFlow(createContact(false), {
        flow: Object.assign(new PaymentFlow(), storedFlow),
        contactData: {},
      })
    ).rejects.toThrow('expired');
    expect(setupPaymentFlow).not.toHaveBeenCalled();
  });

  it('carries out a taken flow that was set up on a redirect', async () => {
    // The contact already pays with the provider, so nothing is released
    getContribution.mockResolvedValue(
      createContribution({
        provider: PaymentProviderName.GoCardless,
        subscriptionId: null,
      })
    );
    getAccounts.mockResolvedValue([
      Object.assign(new ContactPaymentAccount(), {
        provider: PaymentProviderName.GoCardless,
        method: PaymentMethod.GoCardlessDirectDebit,
      }),
    ]);

    const result = await PaymentFlowServiceV2.startTakenPaymentFlow(
      createContact(false),
      {
        flow: Object.assign(new PaymentFlow(), redirectedFlow),
        completedFlow: mandate,
        contactData: {},
      }
    );

    expect(result).toEqual({ status: 'done' });
    expect(processRedirectedFlow).toHaveBeenCalledExactlyOnceWith(
      startForm,
      mandate
    );
    expect(redirectPaymentFlow).not.toHaveBeenCalled();
  });

  it('removes what was set up on a redirect for a contact who can no longer start the flow', async () => {
    canProcessPaymentFlow.mockResolvedValue(false);
    flows.findOneBy.mockResolvedValue(null);

    await expect(
      PaymentFlowServiceV2.startTakenPaymentFlow(createContact(false), {
        flow: Object.assign(new PaymentFlow(), redirectedFlow),
        completedFlow: mandate,
        contactData: {},
      })
    ).rejects.toThrow("Can't update contribution");
    expect(discardRedirectedFlow).toHaveBeenCalledExactlyOnceWith(mandate);
    expect(processRedirectedFlow).not.toHaveBeenCalled();
  });
});
