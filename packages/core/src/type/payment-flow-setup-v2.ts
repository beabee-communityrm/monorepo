import type { CompletedPaymentFlowV2 } from './completed-payment-flow-v2.js';

/**
 * How far a provider got with setting up a payment flow: it either sent the
 * member away to set it up, or the flow is complete already
 */
export type PaymentFlowSetupV2 =
  | { status: 'redirect'; id: string; redirectUrl: string }
  | ({ status: 'complete' } & CompletedPaymentFlowV2);
