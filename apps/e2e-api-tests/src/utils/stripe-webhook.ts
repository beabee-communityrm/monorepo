import { Option } from '@beabee/test-utils/database';

import Stripe from 'stripe';

import { db } from './database.ts';
import { apiHost } from './stripe-contact.ts';

/**
 * Deliver an event to the webhook app as Stripe would, signed with the
 * secret the stack verifies with. Stripe decides when and how often it
 * delivers an event, so this is the way to choose the order
 */
export async function deliverWebhookEvent(event: Stripe.Event): Promise<void> {
  const { value: secret } = await db
    .getRepository(Option)
    .findOneByOrFail({ key: 'stripe-webhook-secret' });
  const payload = JSON.stringify(event);
  const res = await fetch(`${apiHost}/webhook/stripe`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'Stripe-Signature': Stripe.webhooks.generateTestHeaderString({
        payload,
        secret,
      }),
    },
    body: payload,
  });
  if (!res.ok) {
    throw new Error(`Delivering ${event.type} failed with ${res.status}`);
  }
}
