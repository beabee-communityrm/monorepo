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
  | ['trackEvent', string, string, string?, number?];

/** The visitor's answer to the Matomo consent banner */
export type MatomoConsent = 'given' | 'declined';
