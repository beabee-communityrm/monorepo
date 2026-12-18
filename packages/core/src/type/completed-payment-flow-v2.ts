/** What a payment flow runs on at its provider */
export interface CompletedPaymentFlowV2 {
  customerId: string | null;
  mandateId: string | null;
  /**
   * The subscription the provider has already started for the flow, and
   * whether its first payment was taken
   */
  subscription?: { id: string; periodEnd: Date; isPaid: boolean };
  /** The one-time payment the provider has already taken or waits to take */
  paymentId?: string;
  /** Set while the flow waits for the member's authentication */
  clientSecret?: string;
}
