/** What a payment runs on at its provider */
export interface PaymentReady {
  customerId: string | null;
  mandateId: string | null;
  /** The subscription the provider has already started for the payment */
  subscription?: { id: string; periodEnd: Date };
  /** Set while the payment waits for the member's authentication */
  clientSecret?: string;
}

/**
 * How far a provider got with a payment: it either sent the member away to
 * set it up, or has what the payment runs on
 */
export type PaymentStart =
  | { status: 'redirect'; id: string; redirectUrl: string }
  | ({ status: 'ready' } & PaymentReady);
