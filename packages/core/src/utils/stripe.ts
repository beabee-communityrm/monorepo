import type Stripe from 'stripe';

import { isAllowedReturnUrl } from './url.js';

/**
 * Find out why a confirmation token doesn't fit the payment it was sent for
 *
 * @param token The token as Stripe holds it
 * @param type The payment method type the payment names
 * @param saves Whether the payment keeps the payment method for later charges
 * @param origins The origins a member may be sent back to
 * @returns What doesn't fit, or nothing for a token that fits
 */
export function getConfirmationTokenMismatch(
  token: Stripe.ConfirmationToken,
  type: Stripe.PaymentMethod.Type,
  saves: boolean,
  origins: string[]
): string | undefined {
  if (token.expires_at && token.expires_at * 1000 <= Date.now()) {
    return 'The token has expired';
  }
  if (token.payment_method_preview?.type !== type) {
    return 'The token is for another payment method';
  }
  if (token.return_url && !isAllowedReturnUrl(token.return_url, origins)) {
    return 'The token returns to a URL that is not allowed';
  }
  // Stripe itself accepts a token that saves the payment method on any payment
  if ((token.setup_future_usage || null) !== (saves ? 'off_session' : null)) {
    return saves
      ? 'The token does not save the payment method'
      : 'The token saves the payment method';
  }
}

/**
 * Splits a time range into consecutive windows of one calendar month, for
 * listing Stripe objects by creation time. Each window ends where the next
 * begins, so together they cover the range exactly once.
 *
 * Without `since` the first window has no start and without `until` the last
 * has no end, so objects older or newer than expected are still covered.
 *
 * @param oldest Where to start splitting if there is no `since`
 * @param now Where to stop splitting if there is no `until`
 * @param since The start of the range, if it is limited
 * @param until The end of the range, if it is limited
 * @returns The windows as Stripe `created` filters
 */
export function getCreatedWindows(
  oldest: Date,
  now: Date,
  since: Date | undefined,
  until: Date | undefined
): Stripe.RangeQueryParam[] {
  const from = since || oldest;
  const to = until || now;

  const windows: Stripe.RangeQueryParam[] = [];
  let start = since && Math.floor(since.getTime() / 1000);
  for (let month = from.getUTCMonth() + 1; ; month++) {
    const cut = Date.UTC(from.getUTCFullYear(), month, 1);
    if (cut >= to.getTime()) break;

    windows.push({
      ...(start !== undefined && { gte: start }),
      lt: cut / 1000,
    });
    start = cut / 1000;
  }
  windows.push({
    ...(start !== undefined && { gte: start }),
    ...(until && { lte: Math.floor(until.getTime() / 1000) }),
  });

  return windows;
}
