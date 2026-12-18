import type { PaymentFlowParamsV2 } from './index.js';

/** The payment method to replace a contact's saved one with */
export interface UpdatePaymentMethodV2Data {
  payment: PaymentFlowParamsV2;
}
