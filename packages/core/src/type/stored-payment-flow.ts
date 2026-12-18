/** A payment flow that was stored for someone who is not a contact yet */
export interface StoredPaymentFlow {
  id: string;
  /** Where the member sets the payment up, if its provider sends them away */
  redirectUrl?: string;
}
