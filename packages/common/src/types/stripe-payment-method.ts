import type { stripePaymentMethods } from '../data/index.js';

/** A payment method that Stripe takes */
export type StripePaymentMethod = (typeof stripePaymentMethods)[number];
