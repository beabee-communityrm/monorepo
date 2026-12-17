import type { ConfirmSignupResult } from '@beabee/beabee-common';

import type { Contact } from '#models/index';

export interface FinalizedSignup {
  contact: Contact;
  /** Where to send the contact after confirming their email */
  postConfirmUrl: string | null;
  confirmedAt: Date | null;
  /** Whether confirming logs the contact in */
  loginOnConfirm: boolean;
  /** Set when the first payment still needs authenticating */
  clientSecret?: string;
  /** Set when the signup was finalized without the contribution it was for */
  paymentError?: ConfirmSignupResult['paymentError'];
}
