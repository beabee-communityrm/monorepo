import {
  CalloutAccess,
  CalloutComponentType,
  ContributionPeriod,
  NewsletterStatus,
} from '@beabee/beabee-common';

import { member, superadmin } from '../../personas.ts';
import type { Scenario, Seeder } from '../../types/seed.ts';

/** The newsletter groups the scenario sets up; the member is in all of them */
export const newsletterGroups = {
  coffee: { id: '7bd89a737b', label: 'Coffee' },
  tea: { id: 'c0b1a133d1', label: 'Tea' },
  kombucha: { id: 'b8e4acb751', label: 'Kombucha' },
};

/** The callout anyone can answer anonymously */
export const anonymousCalloutId = '2e2bac33-451f-46d3-a4a2-fde098d9cb67';

const inMonths = (months: number): Date => {
  const date = new Date();
  date.setMonth(date.getMonth() + months);
  return date;
};

async function applyTestScenario(seed: Seeder): Promise<void> {
  await seed.contact({
    ...superadmin,
    roles: [{ type: 'superadmin' }],
  });
  await seed.contact({
    ...member,
    roles: [{ type: 'member', expires: inMonths(12) }],
    newsletter: {
      status: NewsletterStatus.Subscribed,
      groups: Object.values(newsletterGroups).map((group) => group.id),
    },
  });

  // Two pages for the payment list's pagination
  for (let i = 1; i <= 10; i++) {
    await seed.payment({
      id: `test-payment-${i}`,
      contactId: superadmin.id,
      amount: 5,
      chargeDate: inMonths(-i),
    });
  }

  await seed.callout({
    id: anonymousCalloutId,
    slug: 'your-street',
    access: CalloutAccess.OnlyAnonymous,
    hidden: false,
    slides: [
      {
        id: 'slide1',
        title: 'About you',
        components: [
          {
            id: 'name',
            key: 'name',
            type: CalloutComponentType.INPUT_TEXT_FIELD,
            label: 'Your name',
            input: true,
            validate: { required: true, minLength: 5 },
          },
          {
            id: 'email',
            key: 'email',
            type: CalloutComponentType.INPUT_EMAIL,
            label: 'Your email',
            input: true,
          },
          {
            id: 'needs',
            key: 'needs',
            type: CalloutComponentType.INPUT_SELECTABLE_SELECTBOXES,
            label: 'What does your street need?',
            input: true,
            values: [
              { label: 'Bike lanes', value: 'bikeLanes' },
              { label: 'Street lighting', value: 'streetLighting' },
              { label: 'Something else', value: 'other' },
            ],
            // Shown once a name is entered
            conditional: { show: false, when: 'name', eq: '' },
          },
        ],
      },
    ],
    variant: {
      title: 'What should change on your street?',
      excerpt: 'Tell us, with or without an account',
    },
  });

  await seed.email({
    id: '7cd859c9-efdc-4f7f-8e2f-022404a65af4',
    templateId: 'setup-account',
    name: 'Setup account',
    subject: 'Do you want to setup an account?',
    body: '<p>Hi *|FNAME|*,</p><p>Why not setup an account alongside your donation?</p><p><a href="*|CONFIRMLINK|*"><strong>Setup account</strong></a></p>',
  });

  await seed.options({
    'newsletter-groups': JSON.stringify(Object.values(newsletterGroups)),
    'show-one-time-donation': true,
    'switch-feature-one-time-donation': true,
  });

  // Keeps the payment methods stack up set for the enabled integrations
  await seed.content('join', {
    title: 'Join now!',
    initialAmount: 5,
    initialPeriod: ContributionPeriod.Monthly,
    periods: [
      { name: ContributionPeriod.Monthly, presetAmounts: [3, 5, 10] },
      { name: ContributionPeriod.Annually, presetAmounts: [36, 60, 120] },
      { name: 'one-time', presetAmounts: [3, 5, 10] },
    ],
  });
}

export const testScenario: Scenario = {
  description:
    'The data the API and browser tests rely on. Changes only when a test needs it',
  personas: () => [superadmin, member],
  apply: applyTestScenario,
};
