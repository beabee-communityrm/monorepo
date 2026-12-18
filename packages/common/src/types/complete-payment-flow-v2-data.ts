/** A payment flow to complete after its provider sent the contact back */
export interface CompletePaymentFlowV2Data {
  payment: {
    /** The ID the provider handed the contact back with */
    id: string;
  };
}
