/** The customer and mandate a payment flow runs on at its provider */
export interface CompletedPaymentFlowV2 {
  customerId: string | null;
  mandateId: string | null;
}
