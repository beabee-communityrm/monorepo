import { ContributionPeriod, PaymentMethod } from '@beabee/beabee-common';

import { describe, expect, it, vi } from 'vitest';

import { BadRequestError } from '#errors/index';
import { stripe } from '#lib/stripe';

import { StripeFlowProviderV2 } from './StripeFlowProviderV2.js';

const HOUR = 60 * 60 * 1000;

describe('StripeFlowProviderV2.checkPaymentFlow', () => {
  const retrieveToken = vi.spyOn(stripe.confirmationTokens, 'retrieve');

  it('counts the token of a flow that was stored long ago as expired, without asking Stripe', async () => {
    await expect(
      StripeFlowProviderV2.checkPaymentFlow(
        {
          action: 'start-contribution',
          period: ContributionPeriod.Monthly,
          monthlyAmount: 10,
          payFee: false,
        },
        { method: PaymentMethod.StripeCard, token: 'ctoken_1' },
        new Date(Date.now() - 11 * HOUR - 1000)
      )
    ).rejects.toMatchObject({ subCode: 'confirmation_token_expired' });
    expect(retrieveToken).not.toHaveBeenCalled();
  });

  it.each([PaymentMethod.StripeBACS, PaymentMethod.StripeIdeal] as const)(
    'refuses %s, which a confirmation token cannot pay with yet, without asking Stripe',
    async (method) => {
      await expect(
        StripeFlowProviderV2.checkPaymentFlow(
          { action: 'update-payment-method' },
          { method, token: 'ctoken_1' }
        )
      ).rejects.toBeInstanceOf(BadRequestError);
      expect(retrieveToken).not.toHaveBeenCalled();
    }
  );
});
