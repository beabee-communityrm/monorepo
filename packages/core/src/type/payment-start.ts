/** The customer and mandate a payment runs on at its provider */
export interface PaymentReady {
  customerId: string | null;
  mandateId: string | null;
}

/**
 * How far a provider got with a payment: it either sent the member away to
 * set it up, or has what the payment runs on
 */
export type PaymentStart =
  | { status: 'redirect'; id: string; redirectUrl: string }
  | ({ status: 'ready' } & PaymentReady);
