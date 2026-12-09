import type { PaymentMethod } from '@beabee/beabee-common';

/** A command for Matomo's tracker: a method name followed by its arguments */
export type MatomoCommand =
  | ['setTrackerUrl', string]
  | ['setSiteId', string]
  | ['requireCookieConsent']
  | ['setCookieConsentGiven']
  | ['forgetCookieConsentGiven']
  | ['disableBrowserFeatureDetection']
  | ['setUserId', string]
  | ['resetUserId']
  | ['setReferrerUrl', string]
  | ['setCustomUrl', string]
  | ['setDocumentTitle', string]
  | ['trackPageView']
  | [
      method: 'trackEvent',
      category: string,
      action: string,
      name?: string,
      value?: number,
    ];

/** The CrowdNewsroom form's slide buttons */
export type MatomoSlideAction = 'Next slide' | 'Previous slide';

/** CrowdNewsrooms, and the survey after joining, which uses the same form */
export type MatomoFormCategory = 'CrowdNewsroom' | 'Join survey';

/**
 * The events we send. The positions are Matomo's category, action, name and
 * value; the labels say what each event puts there.
 */
export type MatomoEvent =
  | [category: 'Join', action: 'Continue', period?: string, amount?: number]
  | [category: 'Join', action: 'Chosen method', method: PaymentMethod]
  | [category: 'Join', action: 'Pay']
  | [category: MatomoFormCategory, action: MatomoSlideAction, slide: string]
  | [category: MatomoFormCategory, action: 'Submit', slug: string];

/** The visitor's answer to the Matomo consent banner */
export type MatomoConsent = 'given' | 'declined';
