import {
  CalloutAccess,
  CalloutResponseMode,
  ContributionPeriod,
  NewsletterStatus,
  PaymentMethod,
  PaymentType,
} from '@beabee/beabee-common';
import { PaymentProviderName } from '@beabee/core/type';

import { radio, textarea, textfield } from '../../callout-components.ts';
import type {
  ContactFactoryOptions,
  ContributorState,
  DevCallout,
  Persona,
  Scenario,
  Seeder,
} from '../../types/seed.ts';
import { newsletterGroups, testScenario } from './test.ts';

const PASSWORD = 'BeabeeDev1';

const inDays = (days: number): Date =>
  new Date(Date.now() + days * 24 * 60 * 60 * 1000);
const inMonths = (months: number): Date => {
  const date = new Date();
  date.setMonth(date.getMonth() + months);
  return date;
};

/** Fixed, readable UUIDs, so applying the scenario again updates its rows */
const devId = (n: number): string =>
  `de000000-0000-4000-8000-${n.toString().padStart(12, '0')}`;

const persona = (n: number, state: string, firstname: string): Persona => ({
  id: devId(n),
  email: `dev-${state}@beabee.io`,
  firstname,
  lastname: state
    .split('-')
    .map((word) => word[0].toUpperCase() + word.slice(1))
    .join(' '),
  password: PASSWORD,
});

/** One persona for each state of the home page's contribution card */
const personas = {
  monthly: persona(1, 'monthly', 'Mona'),
  annual: persona(2, 'annual', 'Anna'),
  cancelling: persona(3, 'cancelling', 'Carl'),
  cancelled: persona(4, 'cancelled', 'Cleo'),
  cancelledUnpaid: persona(5, 'cancelled-unpaid', 'Cyril'),
  oneTime: persona(6, 'one-time', 'Otto'),
  none: persona(7, 'none', 'Nora'),
  responses: persona(8, 'responses', 'Rosa'),
};

const manualAccount: NonNullable<ContactFactoryOptions['paymentAccounts']> = [
  { provider: PaymentProviderName.Manual, method: PaymentMethod.Manual },
];

const member = (expires: Date): NonNullable<ContactFactoryOptions['roles']> => [
  { type: 'member', expires },
];

const manualContribution = (
  period: ContributionPeriod,
  monthlyAmount: number,
  cancelledAt: Date | null = null
): NonNullable<ContactFactoryOptions['contribution']> => ({
  provider: PaymentProviderName.Manual,
  period,
  monthlyAmount,
  payFee: false,
  cancelledAt,
});

const groupIds = Object.values(newsletterGroups).map(({ id }) => id);

const monthlyPayments = (amount: number, from: number, count: number) =>
  Array.from({ length: count }, (_, i) => ({ amount, monthsAgo: from + i }));

const states = {
  monthly: (amount: number): ContributorState => ({
    options: {
      roles: member(inDays(20)),
      contribution: manualContribution(ContributionPeriod.Monthly, amount),
      paymentAccounts: manualAccount,
    },
    payments: monthlyPayments(amount, 0, 6),
  }),
  annual: (amount: number): ContributorState => ({
    options: {
      roles: member(inMonths(8)),
      contribution: manualContribution(ContributionPeriod.Annually, amount),
      paymentAccounts: manualAccount,
    },
    payments: [
      { amount: amount * 12, monthsAgo: 4 },
      { amount: amount * 12, monthsAgo: 16 },
    ],
  }),
  cancelling: (amount: number): ContributorState => ({
    options: {
      roles: member(inDays(18)),
      contribution: manualContribution(
        ContributionPeriod.Monthly,
        amount,
        inDays(-5)
      ),
      paymentAccounts: manualAccount,
    },
    payments: monthlyPayments(amount, 0, 4),
  }),
  cancelled: (amount: number, paid = true): ContributorState => ({
    options: {
      roles: member(inMonths(-2)),
      contribution: manualContribution(
        ContributionPeriod.Monthly,
        amount,
        inMonths(-3)
      ),
    },
    payments: paid ? monthlyPayments(amount, 3, 5) : [],
  }),
  oneTime: (amount: number): ContributorState => ({
    options: {},
    payments: [
      { amount, monthsAgo: 2, type: PaymentType.OneTime },
      { amount: amount * 2, monthsAgo: 9, type: PaymentType.OneTime },
    ],
  }),
  none: (): ContributorState => ({ options: {}, payments: [] }),
};

const FIRST_NAMES = [
  'Ada',
  'Ben',
  'Chloe',
  'Deniz',
  'Elif',
  'Femi',
  'Greta',
  'Hugo',
  'Ines',
  'Jonas',
  'Kemal',
  'Lena',
  'Malik',
  'Nina',
  'Omar',
  'Pia',
  'Quinn',
  'Rahel',
  'Sami',
  'Tess',
  'Uma',
  'Vito',
  'Wren',
  'Xenia',
  'Yusuf',
  'Zoe',
  'Arlo',
  'Bea',
  'Cem',
  'Dana',
];
const LAST_NAMES = ['Becker', 'Okafor', 'Novak', 'Schmidt', 'Haddad', 'Ross'];

/** Contacts across all states, so the admin lists and filters have data */
const crowd = FIRST_NAMES.map((firstname, i) => {
  const state = [
    states.monthly(3 + (i % 4) * 2),
    states.annual(5),
    states.monthly(10),
    states.cancelled(5),
    states.oneTime(20),
    states.none(),
    states.cancelling(5),
  ][i % 7];
  return {
    id: devId(100 + i),
    firstname,
    lastname: LAST_NAMES[i % LAST_NAMES.length],
    email: `dev-${firstname.toLowerCase()}@beabee.io`,
    state,
    newsletter:
      i % 3 === 0
        ? undefined
        : {
            status: NewsletterStatus.Subscribed,
            groups: groupIds.slice(0, (i % groupIds.length) + 1),
          },
  };
});

async function seedContributor(
  seed: Seeder,
  contact: ContactFactoryOptions & { id: string },
  { options, payments }: ContributorState
): Promise<void> {
  await seed.contact({ ...contact, ...options });
  for (const [i, { amount, monthsAgo, type }] of payments.entries()) {
    await seed.payment({
      id: `dev-payment-${contact.id}-${i}`,
      contactId: contact.id,
      amount,
      chargeDate: inMonths(-monthsAgo),
      ...(type && { type }),
    });
  }
}

/** Radio options whose values are their lowercase labels */
const choices = (labels: string[]) =>
  labels.map((label) => ({ label, value: label.toLowerCase() }));

const MOODS = ['Good', 'Okay', 'Bad'];
const STREETS = ['High Street', 'Station Road', 'Park Lane', 'Mill Lane'];

const callouts: DevCallout[] = [
  {
    id: devId(201),
    slug: 'local-news',
    title: 'What should we report on?',
    excerpt: 'Tell us the stories in your area that nobody covers',
    access: CalloutAccess.Member,
    responseMode: CalloutResponseMode.Single,
    starts: inMonths(-1),
    expires: inMonths(2),
    slides: [
      {
        id: 'story',
        title: 'Your story',
        components: [
          textfield('topic', 'Topic', { validate: { required: true } }),
          textarea('details', 'What happened?'),
        ],
      },
    ],
    answer: (n) => ({
      story: {
        topic: `Story idea ${n}`,
        details: `A story about ${STREETS[n % STREETS.length]}.`,
      },
    }),
  },
  {
    id: devId(202),
    slug: 'neighbourhood-mood',
    title: 'How is your neighbourhood doing?',
    excerpt: 'Anyone can answer, with or without an account',
    access: CalloutAccess.Anonymous,
    responseMode: CalloutResponseMode.Multiple,
    starts: inDays(-10),
    expires: null,
    slides: [
      {
        id: 'mood',
        title: 'Your neighbourhood',
        components: [
          radio('mood', 'How are things?', choices(MOODS)),
          textfield('street', 'Which street?'),
        ],
      },
    ],
    answer: (n) => ({
      mood: {
        mood: MOODS[n % MOODS.length].toLowerCase(),
        street: STREETS[n % STREETS.length],
      },
    }),
  },
  {
    id: devId(203),
    slug: 'rent-survey',
    title: 'Rent survey',
    excerpt: 'Three short pages about what you pay and what you get',
    access: CalloutAccess.Member,
    responseMode: CalloutResponseMode.Single,
    starts: inDays(-3),
    expires: inMonths(1),
    slides: [
      {
        id: 'home',
        title: 'Your home',
        navigation: { nextSlideId: 'rent' },
        components: [
          radio('type', 'You live in', choices(['Flat', 'House', 'Room'])),
        ],
      },
      {
        id: 'rent',
        title: 'Your rent',
        navigation: { nextSlideId: 'comments' },
        components: [
          textfield('amount', 'Monthly rent', { validate: { required: true } }),
        ],
      },
      {
        id: 'comments',
        title: 'Anything else?',
        components: [textarea('comments', 'Comments')],
      },
    ],
    answer: (n) => ({
      home: { type: ['flat', 'house', 'room'][n % 3] },
      rent: { amount: `${600 + n * 25}` },
      comments: { comments: n % 2 ? 'The heating is broken.' : '' },
    }),
  },
  {
    id: devId(204),
    slug: 'election-questions',
    title: 'Questions for the candidates',
    excerpt: 'Ended: the answers went into our election coverage',
    access: CalloutAccess.Member,
    responseMode: CalloutResponseMode.Single,
    starts: inMonths(-5),
    expires: inMonths(-3),
    slides: [
      {
        id: 'question',
        title: 'Your question',
        components: [textarea('question', 'What would you ask?')],
      },
    ],
    answer: (n) => ({ question: { question: `Question number ${n}?` } }),
  },
  {
    id: devId(205),
    slug: 'summer-photos',
    title: 'Summer in the city',
    excerpt: 'Ended: thanks for all the photo ideas',
    access: CalloutAccess.Guest,
    responseMode: CalloutResponseMode.Single,
    starts: inMonths(-8),
    expires: inMonths(-6),
    slides: [
      {
        id: 'idea',
        title: 'Your idea',
        components: [textfield('place', 'Where should we take a photo?')],
      },
    ],
    answer: (n) => ({ idea: { place: STREETS[n % STREETS.length] } }),
  },
];

async function applyDevScenario(seed: Seeder): Promise<void> {
  await testScenario.apply(seed);

  await seedContributor(seed, personas.monthly, states.monthly(5));
  await seedContributor(seed, personas.annual, states.annual(10));
  await seedContributor(seed, personas.cancelling, states.cancelling(3));
  await seedContributor(seed, personas.cancelled, states.cancelled(5));
  await seedContributor(
    seed,
    personas.cancelledUnpaid,
    states.cancelled(5, false)
  );
  await seedContributor(seed, personas.oneTime, states.oneTime(25));
  await seedContributor(seed, personas.none, states.none());
  await seedContributor(
    seed,
    {
      ...personas.responses,
      newsletter: { status: NewsletterStatus.Subscribed, groups: groupIds },
    },
    states.monthly(10)
  );

  for (const { state, newsletter, ...contact } of crowd) {
    await seedContributor(seed, contact, {
      ...state,
      options: { ...state.options, ...(newsletter && { newsletter }) },
    });
  }

  // The responses persona answers every callout, the crowd fills them up
  const respondents = [
    personas.responses.id,
    ...crowd.map(({ id }) => id),
    null,
  ];
  for (const [c, callout] of callouts.entries()) {
    const { id, title, excerpt, answer, ...options } = callout;
    await seed.callout({
      ...options,
      id,
      hidden: false,
      variant: { title, excerpt },
    });
    const count = 4 + c * 3;
    for (let n = 1; n <= count; n++) {
      await seed.calloutResponse({
        id: devId(1000 + c * 100 + n),
        calloutId: id,
        number: n,
        contactId: respondents[(n - 1) % respondents.length],
        answers: answer(n),
      });
    }
  }

  await seed.notice({
    id: devId(301),
    name: 'Rent survey',
    text: 'Our rent survey is open: tell us what you pay',
    buttonText: 'Take part',
    url: '/crowdnewsroom/rent-survey',
  });
  await seed.notice({
    id: devId(302),
    name: 'Members meeting',
    text: 'Join our members meeting next month',
    starts: inDays(-7),
    expires: inMonths(1),
  });
  await seed.notice({
    id: devId(303),
    name: 'Election coverage',
    text: 'Read our election coverage',
    starts: inMonths(-4),
    expires: inMonths(-3),
  });

  await seed.content('profile', {
    introMessage:
      '<p>Welcome to the dev stack. Every contribution state has its own login, see <code>yarn dev-cli seed list</code>.</p>',
  });
}

export const devScenario: Scenario = {
  description:
    'Data for working by hand, on top of test: a login per contribution state, contacts, callouts with responses and notices',
  personas: [...testScenario.personas, ...Object.values(personas)],
  apply: applyDevScenario,
};
