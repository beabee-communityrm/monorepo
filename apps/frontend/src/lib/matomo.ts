import { ref } from 'vue';
import type { RouteLocationNormalized, Router } from 'vue-router';

import type { MatomoCommand, MatomoConsent } from '#type/matomo';

import env from '../env';
import { currentUser } from '../store';
import { i18n } from './i18n';

const CAMPAIGN_PARAM = /^(mtm|pk|utm|matomo|piwik)_/;
const CONSENT_KEY = 'matomo-consent';

function readConsent(): MatomoConsent | null {
  try {
    const value = localStorage.getItem(CONSENT_KEY);
    return value === 'given' || value === 'declined' ? value : null;
  } catch {
    return null;
  }
}

/** Whether this instance has Matomo set up */
export const matomoEnabled = !!env.matomoUrl && !!env.matomoSiteId;

/** The visitor's answer to the consent banner, `null` until they answer */
export const matomoConsent = ref<MatomoConsent | null>(readConsent());

/** Whether the banner shows: until the first answer, and when opened from "Cookie settings" */
export const matomoConsentOpen = ref(matomoConsent.value === null);

function storeConsent(consent: MatomoConsent) {
  matomoConsent.value = consent;
  matomoConsentOpen.value = false;
  try {
    localStorage.setItem(CONSENT_KEY, consent);
  } catch {
    // Storage can be blocked, e.g. in an iframe: the answer lasts this page load
  }
}

function push(...command: MatomoCommand) {
  window._paq?.push(command);
}

function pushUserId() {
  if (matomoConsent.value === 'given' && currentUser.value) {
    push('setUserId', currentUser.value.id);
  } else {
    push('resetUserId');
  }
}

/** Turns on Matomo's cookies and the User ID */
export function giveMatomoConsent(): void {
  storeConsent('given');
  push('setCookieConsentGiven');
  pushUserId();
}

/** Keeps tracking cookieless, undoing an earlier yes */
export function declineMatomoConsent(): void {
  if (matomoConsent.value === 'given') {
    push('forgetCookieConsentGiven');
    push('disableBrowserFeatureDetection');
    push('resetUserId');
  }
  storeConsent('declined');
}

/** Shows the banner again, keeping the current answer until a new one */
export function openMatomoConsent(): void {
  matomoConsentOpen.value = true;
}

/**
 * Tracks an action that doesn't change the page, such as a join form button.
 * Shows in Matomo under Behaviour › Events.
 *
 * @param name Which thing the action happened to, e.g. the CrowdNewsroom slide
 * @param value A number Matomo adds up and averages per name, e.g. an amount
 */
export function trackMatomoEvent(
  category: string,
  action: string,
  name?: string,
  value?: number
): void {
  push('trackEvent', category, action, name, value);
}

function trackedUrl(to: RouteLocationNormalized): string {
  // The route pattern unless the route asks for the real path:
  // /auth/reset-password/3f9a… becomes /auth/reset-password/:id
  const path = to.meta.matomoRealPath
    ? to.path
    : (to.matched.at(-1)?.path ?? to.path);

  // Only Matomo's campaign parameters (mtm_campaign, utm_source…), so payment
  // returns like setup_intent_client_secret are dropped
  const query = new URLSearchParams();
  for (const [key, value] of Object.entries(to.query)) {
    if (CAMPAIGN_PARAM.test(key) && typeof value === 'string') {
      query.set(key, value);
    }
  }

  const search = query.toString() ? `?${query}` : '';
  return window.location.origin + path + search;
}

/**
 * Loads the Matomo tracker and tracks a page view on every navigation.
 * Cookieless until the visitor consents. Does nothing without a Matomo URL and
 * site ID.
 */
export function initMatomo(router: Router): void {
  if (!matomoEnabled) {
    return;
  }

  const url = env.matomoUrl.replace(/\/$/, '');

  const queue: MatomoCommand[] = [];
  window._paq ??= queue;
  push('setTrackerUrl', `${url}/matomo.php`);
  push('setSiteId', env.matomoSiteId);
  push('requireCookieConsent');
  push('disableBrowserFeatureDetection');
  if (matomoConsent.value === 'given') {
    push('setCookieConsentGiven');
  }

  // An answer given in another tab
  window.addEventListener('storage', (event) => {
    if (event.key !== CONSENT_KEY || event.newValue === matomoConsent.value) {
      return;
    }
    if (event.newValue === 'given') {
      giveMatomoConsent();
    } else if (event.newValue === 'declined') {
      declineMatomoConsent();
    }
  });

  const script = document.createElement('script');
  script.async = true;
  script.src = `${url}/matomo.js`;
  document.head.appendChild(script);

  let previousUrl: string | undefined;

  router.afterEach((to, from, failure) => {
    if (
      failure ||
      // `/` only redirects
      to.path === '/' ||
      to.path === from.path ||
      // Don't track admin pages
      to.path.startsWith('/admin')
    ) {
      return;
    }

    const pageUrl = trackedUrl(to);

    if (previousUrl) {
      push('setReferrerUrl', previousUrl);
    }
    pushUserId();
    push('setCustomUrl', pageUrl);
    push('setDocumentTitle', i18n.global.t(to.meta.pageTitle));
    push('trackPageView');

    previousUrl = pageUrl;
  });
}
