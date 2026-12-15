import type { ContentData, ContentId } from '@beabee/beabee-common';

import type { OptionKey } from '#services/OptionsService';

/** How an option stores a content field's value */
export type ContentOptionType = 'text' | 'int' | 'bool' | 'list' | 'json';

/**
 * Where a content field is stored: in the content row with its default, in
 * an option, or nowhere as the API computes it
 */
export type ContentField =
  | [type: 'data', def: unknown]
  | [type: 'option', key: OptionKey, keyType: ContentOptionType]
  | [type: 'readonly'];

function withFields<Id extends ContentId>(
  fields: Record<keyof ContentData<Id>, ContentField>
): Record<keyof ContentData<Id>, ContentField> {
  return fields;
}

/** Where each content field is stored */
export const contentFields = {
  contacts: withFields<'contacts'>({
    tags: ['option', 'available-tags', 'list'],
    manualPaymentSources: [
      'option',
      'available-manual-payment-sources',
      'list',
    ],
  }),
  email: withFields<'email'>({
    footer: ['readonly'],
    supportEmail: ['option', 'support-email', 'text'],
    supportEmailName: ['option', 'support-email-from', 'text'],
  }),
  general: withFields<'general'>({
    backgroundUrl: ['data', ''],
    currencyCode: ['readonly'],
    currencySymbol: ['readonly'],
    footerLinks: ['data', []],
    hideContribution: ['data', false],
    logoUrl: ['option', 'logo', 'text'],
    oidcEnabled: ['readonly'],
    organisationName: ['option', 'organisation', 'text'],
    siteUrl: ['option', 'home-link-url', 'text'],
    supportEmail: ['option', 'support-email', 'text'],
    theme: ['option', 'theme', 'json'],
    termsLink: ['option', 'footer-terms-link-url', 'text'],
    privacyLink: ['option', 'footer-privacy-link-url', 'text'],
    impressumLink: ['option', 'footer-impressum-link-url', 'text'],
    locale: ['option', 'locale', 'text'],
    enableOneTimeDonations: [
      'option',
      'switch-feature-one-time-donation',
      'bool',
    ],
  }),
  join: withFields<'join'>({
    initialAmount: ['data', 0],
    initialPeriod: ['data', ''],
    minMonthlyAmount: ['option', 'contribution-min-monthly-amount', 'int'],
    periods: ['data', []],
    paymentMethods: ['data', []],
    showAbsorbFee: ['option', 'show-absorb-fee', 'bool'],
    showNoContribution: ['data', false],
    stripeCountry: ['readonly'],
    stripePublicKey: ['readonly'],
    subtitle: ['data', ''],
    title: ['data', ''],
    showGoogleApplePay: ['data', false],
    showVatNumber: ['data', false],
  }),
  'join/setup': withFields<'join/setup'>({
    mailOptIn: ['data', ''],
    mailText: ['data', ''],
    mailTitle: ['data', ''],
    newsletterOptIn: ['data', ''],
    newsletterText: ['data', ''],
    newsletterTitle: ['data', ''],
    newsletterGroups: ['data', []],
    showMailOptIn: ['option', 'show-mail-opt-in', 'bool'],
    showNewsletterOptIn: ['data', false],
    showOrganisationName: ['data', false],
    surveyRequired: ['data', false],
    surveySlug: ['option', 'join-survey', 'text'],
    surveyText: ['data', ''],
    welcome: ['data', ''],
  }),
  profile: withFields<'profile'>({
    introMessage: ['data', ''],
  }),
  share: withFields<'share'>({
    description: ['option', 'share-description', 'text'],
    image: ['option', 'share-image', 'text'],
    title: ['option', 'share-title', 'text'],
    twitterHandle: ['option', 'share-twitter-handle', 'text'],
  }),
  payment: withFields<'payment'>({
    stripePublicKey: ['readonly'],
    stripeCountry: ['readonly'],
    taxRateRecurring: ['data', null],
    taxRateOneTime: ['data', null],
    noticeText: ['data', ''],
    showOneTimeDonation: ['option', 'show-one-time-donation', 'bool'],
  }),
  telegram: withFields<'telegram'>({
    welcomeMessageMd: [
      'data',
      "*Hello*, I'm your Callout bot\\. Use me to list and answer callouts from [beabee](https://beabee.io/)\\.",
    ],
  }),
} as const;

/**
 * The option value for a content field's value, or undefined if the value
 * doesn't have the option's type
 */
export function toContentOptionValue(
  type: ContentOptionType,
  value: unknown
): string | number | boolean | undefined {
  switch (type) {
    case 'text':
      return typeof value === 'string' ? value : undefined;
    case 'int':
      return typeof value === 'number' ? value : undefined;
    case 'bool':
      return typeof value === 'boolean' ? value : undefined;
    case 'list':
      return Array.isArray(value) ? value.join(',') : undefined;
    case 'json':
      return JSON.stringify(value);
  }
}
