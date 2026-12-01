import type { RouteLocationNormalized, Router } from 'vue-router';

import type { MatomoCommand } from '#type/matomo';

import env from '../env';
import { i18n } from './i18n';

const CAMPAIGN_PARAM = /^(mtm|pk|utm|matomo|piwik)_/;

function push(...command: MatomoCommand) {
  window._paq?.push(command);
}

function trackedUrl(to: RouteLocationNormalized): string {
  // The real path on CrowdNewsroom pages, the route pattern elsewhere:
  // /auth/reset-password/3f9a… becomes /auth/reset-password/:id
  const path = to.path.startsWith('/crowdnewsroom/')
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

  const search = query.size ? `?${query}` : '';
  return window.location.origin + path + search;
}

/**
 * Loads the Matomo tracker and tracks a page view on every navigation.
 * Cookieless until the visitor consents. Does nothing without a Matomo URL and
 * site ID.
 */
export function initMatomo(router: Router): void {
  if (!env.matomoUrl || !env.matomoSiteId) {
    return;
  }

  const url = env.matomoUrl.replace(/\/$/, '');

  const queue: MatomoCommand[] = [];
  window._paq ??= queue;
  push('setTrackerUrl', `${url}/matomo.php`);
  push('setSiteId', env.matomoSiteId);
  push('requireCookieConsent');
  push('disableBrowserFeatureDetection');
  push('enableLinkTracking');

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
      to.path.startsWith('/admin')
    ) {
      return;
    }

    const pageUrl = trackedUrl(to);

    if (previousUrl) {
      push('setReferrerUrl', previousUrl);
    }
    push('setCustomUrl', pageUrl);
    push('setDocumentTitle', i18n.global.t(to.meta.pageTitle));
    push('trackPageView');

    previousUrl = pageUrl;
  });
}
