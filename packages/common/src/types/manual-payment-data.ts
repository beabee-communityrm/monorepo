/** How a contribution an admin records by hand is paid */
export interface ManualPaymentData {
  method: 'manual';
  source?: string;
  reference?: string;
}
