export interface ConfirmSignupResult {
  /** Where to send the member next, the setup page when null */
  postConfirmUrl: string | null;
  /** Set when the first payment still needs the member to authenticate it */
  paymentClientSecret?: string;
  /**
   * Set when the contribution was not started: its payment was stored for
   * too long, or it failed
   */
  paymentError?: 'expired' | 'failed';
}
