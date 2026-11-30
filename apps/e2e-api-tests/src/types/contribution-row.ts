import type { PaymentMethod } from '@beabee/beabee-common';

/** A contact's row in the contact_contribution table */
export interface ContributionRow {
  method: PaymentMethod | null;
  customerId: string | null;
  mandateId: string | null;
  subscriptionId: string | null;
  payFee: boolean | null;
  nextAmount: { chargeable: number; monthly: number; pending?: true } | null;
  cancelledAt: Date | null;
}
