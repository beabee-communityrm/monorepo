import type {
  ContactOriginData,
  CreatePaymentData,
  CreatePaymentV2Data,
  NewsletterStatus,
  StartContributionData,
  StartContributionV2Data,
} from '@beabee/beabee-common';

export interface SignupData {
  email: string;
  contribution?: StartContributionData;
  oneTimePayment?: CreatePaymentData;
  origin?: ContactOriginData;
  newsletterStatus?: NewsletterStatus;
  newsletterGroups?: string[];
  firstname?: string;
  lastname?: string;
  /** Where to send the member after confirming their email, defaults to the setup page */
  postConfirmUrl?: string;
}

/**
 * A signup whose contribution or one-time payment names how it is paid. A
 * signup takes a payment the member has set up in the browser
 */
export interface SignupV2Data extends Omit<
  SignupData,
  'contribution' | 'oneTimePayment'
> {
  contribution?: StartContributionV2Data;
  oneTimePayment?: CreatePaymentV2Data;
}
