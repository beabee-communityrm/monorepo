import {
  ActivityEventType,
  ContributionPeriod,
  PaymentMethod,
} from '@beabee/beabee-common';

import { beforeEach, describe, expect, it, vi } from 'vitest';

import {
  Contact,
  ContactContribution,
  ContactPaymentAccount,
  ContactRole,
} from '#models/index';
import { StripeFlowProviderV2 } from '#providers/payment-flow/index';
import ActivityService from '#services/ActivityService';
import PaymentService from '#services/PaymentService';
import { PaymentFlowForm } from '#type/index';
import { PaymentProviderName } from '#type/payment-provider-name';

import PaymentFlowServiceV2 from './PaymentFlowServiceV2.js';

const flows = vi.hoisted(() => ({ findOneBy: vi.fn(), update: vi.fn() }));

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
