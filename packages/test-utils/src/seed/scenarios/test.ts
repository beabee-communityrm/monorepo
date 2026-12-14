import {
  CalloutAccess,
  CalloutComponentType,
  NewsletterStatus,
} from '@beabee/beabee-common';
import { Content, Email, Option } from '@beabee/core/models';

import type { EntityManager } from 'typeorm';

import { member, testUser } from '../../personas.ts';
import type { Scenario } from '../../types/seed.ts';
import { createCallout } from '../callout.ts';
import { createContact } from '../contact.ts';
import { createPayment } from '../payment.ts';

const NEWSLETTER_GROUPS = [
  { id: '7bd89a737b', label: 'Coffee' },
  { id: 'c0b1a133d1', label: 'Tea' },
  { id: 'b8e4acb751', label: 'Kombucha' },
];

const inMonths = (months: number): Date => {
  const date = new Date();
  date.setMonth(date.getMonth() + months);
  return date;
};

async function applyTestScenario(db: EntityManager): Promise<void> {
  await createContact(db, {
    persona: testUser,
    roles: [{ type: 'superadmin' }],
  });
  await createContact(db, {
    persona: member,
    roles: [{ type: 'member', expires: inMonths(12) }],
    newsletter: {
      status: NewsletterStatus.Subscribed,
      groups: NEWSLETTER_GROUPS.map((group) => group.id),
    },
  });

  // Two pages for the payment list's pagination
  for (let i = 1; i <= 10; i++) {
    await createPayment(db, {
      id: `test-payment-${i}`,
      contactId: testUser.id,
      amount: 5,
      chargeDate: inMonths(-i),
    });
  }

  await createCallout(db, {
    id: '2e2bac33-451f-46d3-a4a2-fde098d9cb67',
    slug: 'test-cnr-anonymous',
    access: CalloutAccess.OnlyAnonymous,
    slides: [
      {
        id: 'slide1',
        title: 'Name',
        navigation: { nextSlideId: '' },
        components: [
          {
            id: 'name',
            key: 'name',
            type: CalloutComponentType.INPUT_TEXT_FIELD,
            label: 'Name',
            input: true,
            validate: { required: true, minLength: 5 },
          },
          {
            id: 'email',
            key: 'email',
            type: CalloutComponentType.INPUT_EMAIL,
            label: 'Email',
            input: true,
          },
          {
            id: 'testFramework',
            key: 'testFramework',
            type: CalloutComponentType.INPUT_SELECTABLE_SELECTBOXES,
            label: 'Test framework',
            input: true,
            values: [
              { label: 'Playwright', value: 'playwright' },
              { label: 'Vitest', value: 'vitest' },
              { label: 'Other', value: 'other' },
            ],
            // Shown once a name is entered
            conditional: { show: false, when: 'name', eq: '' },
          },
        ],
      },
    ],
    variant: {
      id: '5bdb4381-ff7c-47f0-b7aa-aa1e9ba0c823',
      title: 'Anonymous callout',
      excerpt: 'Callout for anonymous responses',
      slideNavigation: {
        slide1: { nextText: 'Next', prevText: 'Back', submitText: 'Submit' },
      },
    },
  });

  await db.getRepository(Email).save({
    id: '7cd859c9-efdc-4f7f-8e2f-022404a65af4',
    templateId: 'setup-account',
    name: 'Setup account',
    subject: 'Do you want to setup an account?',
    body: '<p>Hi *|FNAME|*,</p><p>Why not setup an account alongside your donation?</p><p><a href="*|CONFIRMLINK|*"><strong>Setup account</strong></a></p>',
  });

  await db.getRepository(Option).save([
    { key: 'newsletter-groups', value: JSON.stringify(NEWSLETTER_GROUPS) },
    { key: 'show-one-time-donation', value: 'true' },
    { key: 'switch-feature-one-time-donation', value: 'true' },
  ]);

  // Keeps the payment methods stack up set for the enabled integrations
  const join = await db.getRepository(Content).findOneBy({ id: 'join' });
  await db.getRepository(Content).save({
    id: 'join',
    data: {
      ...join?.data,
      title: 'Join now!',
      initialAmount: 5,
      initialPeriod: 'monthly',
      periods: [
        { name: 'monthly', presetAmounts: [3, 5, 10] },
        { name: 'annually', presetAmounts: [36, 60, 120] },
        { name: 'one-time', presetAmounts: [3, 5, 10] },
      ],
    },
  });
}

export const testScenario: Scenario = {
  description:
    'The data the API and browser tests rely on. Changes only when a test needs it',
  personas: [testUser, member],
  apply: applyTestScenario,
};
