import type { PaymentFlowParamsV2 } from './index.js';

/** A one-time payment to take, with how it is paid */
export interface CreatePaymentV2Data {
  amount: number;
  payFee: boolean;
  payment: PaymentFlowParamsV2;
}
