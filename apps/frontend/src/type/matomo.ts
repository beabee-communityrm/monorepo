/** A command for Matomo's tracker: a method name followed by its arguments */
export type MatomoCommand =
  | ['setTrackerUrl', string]
  | ['setSiteId', string]
  | ['requireCookieConsent']
  | ['disableBrowserFeatureDetection']
  | ['enableLinkTracking']
  | ['setReferrerUrl', string]
  | ['setCustomUrl', string]
  | ['setDocumentTitle', string]
  | ['trackPageView'];
