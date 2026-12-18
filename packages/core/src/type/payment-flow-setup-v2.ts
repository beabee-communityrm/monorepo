import type { CompletedPaymentFlowV2 } from './completed-payment-flow-v2.js';

/** The redirect a provider sends a member on to set up a payment flow */
export interface PaymentFlowRedirectV2 {
  status: 'redirect';
  /** The provider's ID for the redirect */
  id: string;
  redirectUrl: string;
}

/**
 * How far a provider got with setting up a payment flow: it either sent the
 * member away to set it up, or the flow is complete already
 */
export type PaymentFlowSetupV2 =
  PaymentFlowRedirectV2 | ({ status: 'complete' } & CompletedPaymentFlowV2);
