import type { PaymentMethod } from '../data/index.js';
import type { StripePaymentMethod } from './index.js';

export interface PaymentFlowParamsGoCardless {
  paymentMethod: PaymentMethod.GoCardlessDirectDebit;
  completeUrl: string;
}

export interface PaymentFlowParamsStripe {
  paymentMethod: StripePaymentMethod;
  completeUrl: string;
  firstname?: string;
  lastname?: string;
  vatNumber?: string;
}

export type PaymentFlowParams =
  PaymentFlowParamsGoCardless | PaymentFlowParamsStripe;
