import type Stripe from 'stripe';
import { describe, expect, it } from 'vitest';

import { getConfirmationTokenMismatch, getCreatedWindows } from './stripe.js';

describe('getCreatedWindows', () => {
  const seconds = (date: string) => new Date(date).getTime() / 1000;
  const now = new Date('2026-11-19T12:00:00Z');

  it('splits by calendar month with open ends', () => {
    expect(
      getCreatedWindows(
        new Date('2026-08-15T09:30:00Z'),
        now,
        undefined,
        undefined
      )
    ).toEqual([
      { lt: seconds('2026-09-01T00:00:00Z') },
      {
        gte: seconds('2026-09-01T00:00:00Z'),
        lt: seconds('2026-10-01T00:00:00Z'),
      },
      {
        gte: seconds('2026-10-01T00:00:00Z'),
        lt: seconds('2026-11-01T00:00:00Z'),
      },
      { gte: seconds('2026-11-01T00:00:00Z') },
    ]);
  });

  it('continues across a year end', () => {
    expect(
      getCreatedWindows(
        new Date('2025-12-10T00:00:00Z'),
        new Date('2026-01-20T00:00:00Z'),
        undefined,
        undefined
      )
    ).toEqual([
      { lt: seconds('2026-01-01T00:00:00Z') },
      { gte: seconds('2026-01-01T00:00:00Z') },
    ]);
  });

  it('closes the ends at since and until', () => {
    expect(
      getCreatedWindows(
        new Date('2020-01-01T00:00:00Z'),
        now,
        new Date('2026-09-20T00:00:00Z'),
        new Date('2026-10-05T00:00:00Z')
      )
    ).toEqual([
      {
        gte: seconds('2026-09-20T00:00:00Z'),
        lt: seconds('2026-10-01T00:00:00Z'),
      },
      {
        gte: seconds('2026-10-01T00:00:00Z'),
        lte: seconds('2026-10-05T00:00:00Z'),
      },
    ]);
  });

  it('returns one open window within a single month', () => {
    expect(
      getCreatedWindows(
        new Date('2026-11-02T00:00:00Z'),
        now,
        undefined,
        undefined
      )
    ).toEqual([{}]);
  });
});

describe('getConfirmationTokenMismatch', () => {
  const origins = ['https://beabee.example'];

  function createToken(
    overrides: Partial<Stripe.ConfirmationToken> = {}
  ): Stripe.ConfirmationToken {
    // The check only reads the fields set here
    return {
      expires_at: Math.floor(Date.now() / 1000) + 3600,
      payment_method_preview: { type: 'card' },
      return_url: 'https://beabee.example/profile/contribution',
      setup_future_usage: 'off_session',
      ...overrides,
    } as Stripe.ConfirmationToken;
  }

  it('accepts a token that fits a payment that saves its method', () => {
    expect(
      getConfirmationTokenMismatch(createToken(), 'card', true, origins)
    ).toBeUndefined();
  });

  it('accepts a token without a return URL', () => {
    expect(
      getConfirmationTokenMismatch(
        createToken({ return_url: null }),
        'card',
        true,
        origins
      )
    ).toBeUndefined();
  });

  it('refuses a token that has expired', () => {
    expect(
      getConfirmationTokenMismatch(
        createToken({ expires_at: Math.floor(Date.now() / 1000) - 1 }),
        'card',
        true,
        origins
      )
    ).toBe('The token has expired');
  });

  it('refuses a token for another payment method', () => {
    expect(
      getConfirmationTokenMismatch(createToken(), 'sepa_debit', true, origins)
    ).toBe('The token is for another payment method');
  });

  it('refuses a token that returns to another origin', () => {
    expect(
      getConfirmationTokenMismatch(
        createToken({ return_url: 'https://evil.example/profile' }),
        'card',
        true,
        origins
      )
    ).toBe('The token returns to a URL that is not allowed');
  });

  it('refuses a token that does not save the method when the payment does', () => {
    for (const setup_future_usage of [null, 'on_session'] as const) {
      expect(
        getConfirmationTokenMismatch(
          createToken({ setup_future_usage }),
          'card',
          true,
          origins
        )
      ).toBe('The token does not save the payment method');
    }
  });

  it('refuses a token that saves the method when the payment does not', () => {
    expect(
      getConfirmationTokenMismatch(createToken(), 'card', false, origins)
    ).toBe('The token saves the payment method');
    expect(
      getConfirmationTokenMismatch(
        createToken({ setup_future_usage: null }),
        'card',
        false,
        origins
      )
    ).toBeUndefined();
  });
});
