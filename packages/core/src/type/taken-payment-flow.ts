import type { PaymentFlowParamsV2 } from '@beabee/beabee-common';

import type { PaymentFlow } from '#models/index';

import type { CompletedPaymentFlowData } from './completed-payment-flow-data.js';
import type { CompletedPaymentFlowV2 } from './completed-payment-flow-v2.js';

/**
 * A stored payment flow that was taken for the person who becomes its
 * contact
 */
export interface TakenPaymentFlow {
  /** The flow as it was stored */
  flow: PaymentFlow<PaymentFlowParamsV2>;
  /** What the flow runs on, if the member set it up on a redirect */
  completedFlow?: CompletedPaymentFlowV2;
  /** What the provider knows about the person */
  contactData: Partial<CompletedPaymentFlowData>;
}
