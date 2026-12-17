import {
  CalloutAccess,
  CalloutResponseMode,
  ContributionPeriod,
  NewsletterStatus,
  PaymentMethod,
  PaymentType,
} from '@beabee/beabee-common';
import { Contact, ContactContribution } from '@beabee/core/models';
import { PaymentProviderName } from '@beabee/core/type';

import { createHash } from 'node:crypto';

import { radio, textarea, textfield } from '../../callout-components.ts';
import { SEPA_IBAN, createStripeContributor } from '../../stripe.ts';
import type {
  ContactFactoryOptions,
  ContributorState,
  DevCallout,
  Persona,
  Scenario,
  Seeder,
} from '../../types/seed.ts';
import type { StripePersona, StripeSeedContext } from '../../types/stripe.ts';
import { logoSvg, pictureSvg } from '../../utils/svg.ts';

const PASSWORD = 'BeabeeDev1!';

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

const titleCase = (text: string): string =>
  text
    .split(/[^a-zA-Z0-9]+/)
    .filter(Boolean)
    .map((word) => word[0].toUpperCase() + word.slice(1))
    .join(' ');

/**
 * Contacts carry the stack's name in their ID and email: providers key on
 * them, so stacks sharing an account don't share a contact, and
 * `stack destroy` finds the stack's contacts there by the email's prefix
 */
const contactId = (stack: string, n: number): string =>
  `de${createHash('sha256').update(stack).digest('hex').slice(0, 6)}-0000-4000-8000-${n.toString().padStart(12, '0')}`;
const contactEmail = (stack: string, name: string): string =>
  `${stack}+dev-${name}@test.beabee.io`;

const persona = (
  stack: string,
  n: number,
  state: string,
  firstname: string
): Persona => ({
  id: contactId(stack, n),
  email: contactEmail(stack, state),
  firstname,
  lastname: titleCase(state),
  password: PASSWORD,
});

/** One persona for each state of the home page's contribution card */
const getPersonas = (stack: string) => ({
  monthly: persona(stack, 1, 'monthly', 'Mona'),
  annual: persona(stack, 2, 'annual', 'Anna'),
  cancelling: persona(stack, 3, 'cancelling', 'Carl'),
  cancelled: persona(stack, 4, 'cancelled', 'Cleo'),
  manualLapsed: persona(stack, 5, 'manual-lapsed', 'Mia'),
  oneTime: persona(stack, 6, 'one-time', 'Otto'),
  none: persona(stack, 7, 'none', 'Nora'),
  responses: persona(stack, 8, 'responses', 'Rosa'),
  // Only on a stack with Stripe and euros
  sepa: persona(stack, 9, 'sepa', 'Sepp'),
});

/** On a stack with Stripe, these personas contribute through Stripe */
const getStripePersonas = (stack: string): StripePersona[] => {
  const personas = getPersonas(stack);
  return [
    {
      persona: personas.monthly,
      contributor: {
        amount: 5,
        period: ContributionPeriod.Monthly,
        startedDaysAgo: 150,
      },
    },
    {
      persona: personas.annual,
      contributor: {
        amount: 120,
        period: ContributionPeriod.Annually,
        startedDaysAgo: 500,
      },
    },
    {
      persona: personas.cancelling,
      contributor: {
        amount: 3,
        period: ContributionPeriod.Monthly,
        startedDaysAgo: 100,
        cancelledDaysAgo: 0,
      },
    },
    {
      persona: personas.cancelled,
      contributor: {
        amount: 5,
        period: ContributionPeriod.Monthly,
        startedDaysAgo: 200,
        cancelledDaysAgo: 100,
      },
    },
    {
      persona: personas.sepa,
      contributor: {
        amount: 8,
        period: ContributionPeriod.Monthly,
        startedDaysAgo: 120,
        iban: SEPA_IBAN.paid,
      },
    },
  ];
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

const newsletterGroups = [
  { id: 'd3a7c1e905', label: 'Weekly briefing' },
  { id: '5b0e8f2a7c', label: 'Events' },
  { id: '9f41d6b3e8', label: 'Investigations' },
];
const groupIds = newsletterGroups.map(({ id }) => id);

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
  cancelled: (amount: number): ContributorState => ({
    options: {
      roles: member(inMonths(-2)),
      contribution: manualContribution(
        ContributionPeriod.Monthly,
        amount,
        inMonths(-3)
      ),
    },
    payments: monthlyPayments(amount, 3, 5),
  }),
  // Manual contributions are paid outside beabee and have no cancel: the
  // membership runs out when the admin's end date passes
  lapsed: (amount: number): ContributorState => ({
    options: {
      roles: member(inMonths(-2)),
      contribution: manualContribution(ContributionPeriod.Monthly, amount),
      paymentAccounts: manualAccount,
    },
    payments: [],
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
const getCrowd = (stack: string) =>
  FIRST_NAMES.map((firstname, i) => {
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
      id: contactId(stack, 100 + i),
      firstname,
      lastname: LAST_NAMES[i % LAST_NAMES.length],
      email: contactEmail(stack, firstname.toLowerCase()),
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
  {
    id: devId(207),
    slug: 'your-street',
    title: 'What should change on your street?',
    excerpt: 'Only without an account: answers stay anonymous',
    access: CalloutAccess.OnlyAnonymous,
    responseMode: CalloutResponseMode.Multiple,
    starts: inDays(-5),
    expires: null,
    slides: [
      {
        id: 'street',
        title: 'Your street',
        components: [
          textfield('street', 'Which street?'),
          textarea('change', 'What should change?'),
        ],
      },
    ],
    answer: (n) => ({
      street: {
        street: STREETS[n % STREETS.length],
        change: 'More trees and a safe crossing',
      },
    }),
  },
];

/** The organisation's name, logo and images, the stack's name for its own */
async function seedOrganisation(seed: Seeder): Promise<void> {
  const stackName = seed.stack?.name ?? 'beabee';
  const name = titleCase(stackName);
  const picture = (n: number, width: number, height: number) =>
    seed.image({
      id: devId(n),
      svg: pictureSvg(`${stackName}-${n}`, width, height),
      width,
      height,
    });

  await seed.content('general', {
    organisationName: name,
    logoUrl: await seed.image({
      id: devId(401),
      svg: logoSvg(stackName),
      width: 400,
      height: 400,
    }),
    backgroundUrl: await picture(402, 1440, 810),
  });
  await seed.content('share', {
    title: `Join ${name}`,
    description: `${name} is a community newsroom: become a member and help decide what we report on.`,
    image: await picture(403, 1200, 627),
  });
  await seed.email({
    id: devId(501),
    templateId: 'welcome',
    name: 'Welcome',
    subject: `Welcome to ${name}`,
    // Emails have no space between paragraphs, so an empty one separates them
    body: `<p>Hi *|FNAME|*,</p><p></p><p>Thank you for joining ${name}. Your membership pays for the stories our community asks for.</p>`,
  });
}

/** The join flow: after paying, members set up their account and answer a survey */
async function seedJoinSetup(seed: Seeder): Promise<void> {
  const survey = await seed.callout({
    id: devId(206),
    slug: 'join-survey',
    hidden: true,
    slides: [
      {
        id: 'about-you',
        title: 'About you',
        components: [
          radio(
            'heardFrom',
            'How did you hear about us?',
            choices(['Friends', 'Social media', 'Newsletter', 'Other'])
          ),
          textarea('interests', 'What should we report on?'),
        ],
      },
    ],
    variant: { title: 'Welcome survey', excerpt: 'Tell us about yourself' },
  });
  await seed.content('join/setup', {
    welcome: 'Welcome! A few more details and you are all set.',
    showNewsletterOptIn: true,
    newsletterTitle: 'Stay in touch',
    newsletterText: '<p>Hear about new stories and callouts first.</p>',
    newsletterOptIn: 'Yes, send me the newsletter',
    newsletterGroups: newsletterGroups.map((group) => ({
      ...group,
      checked: false,
    })),
    showMailOptIn: true,
    mailTitle: 'Our print edition',
    mailText: '<p>Members can get our quarterly print edition by post.</p>',
    mailOptIn: 'Yes, send me the print edition',
    surveySlug: survey.slug,
    surveyRequired: false,
    surveyText: '<p>Help us get to know you: it takes a minute.</p>',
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
  await seed.options({
    'newsletter-groups': JSON.stringify(newsletterGroups),
    'show-one-time-donation': true,
    'switch-feature-one-time-donation': true,
  });
  // Offered to one-time donors after their donation
  await seed.email({
    id: devId(502),
    templateId: 'setup-account',
    name: 'Setup account',
    subject: 'Do you want to set up an account?',
    body: '<p>Hi *|FNAME|*,</p><p></p><p>Why not set up an account alongside your donation?</p><p></p><p><a href="*|CONFIRMLINK|*"><strong>Set up account</strong></a></p>',
  });
}

async function applyDevScenario(seed: Seeder): Promise<void> {
  const stack = seed.stack?.name ?? 'beabee';
  const personas = getPersonas(stack);
  const crowd = getCrowd(stack);
  await seedOrganisation(seed);
  await seedJoinSetup(seed);

  // The Stripe step creates them on a stack with Stripe
  if (!seed.stack?.stripe) {
    await seedContributor(seed, personas.monthly, states.monthly(5));
    await seedContributor(seed, personas.annual, states.annual(10));
    await seedContributor(seed, personas.cancelling, states.cancelling(3));
    await seedContributor(seed, personas.cancelled, states.cancelled(5));
  }
  await seedContributor(seed, personas.manualLapsed, states.lapsed(5));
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
      image: await seed.image({
        id: devId(410 + c),
        svg: pictureSvg(options.slug, 1440, 900),
        width: 1440,
        height: 900,
      }),
      variant: { title, excerpt },
    });
    const count = 4 + c * 3;
    for (let n = 1; n <= count; n++) {
      await seed.calloutResponse({
        id: devId(1000 + c * 100 + n),
        calloutId: id,
        number: n,
        contactId:
          callout.access === CalloutAccess.OnlyAnonymous
            ? null
            : respondents[(n - 1) % respondents.length],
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

/** Create a Stripe persona, or remove what it got if that fails */
async function createStripePersona(
  ctx: StripeSeedContext,
  { persona, contributor }: StripePersona
): Promise<void> {
  const cleanups: (() => Promise<void>)[] = [];
  try {
    await createStripeContributor(
      { ...ctx, onCleanup: (cleanup) => cleanups.unshift(cleanup) },
      { ...contributor, contact: persona }
    );
  } catch (error) {
    for (const cleanup of cleanups) {
      await cleanup();
    }
    throw error;
  }
}

async function applyDevStripe(ctx: StripeSeedContext): Promise<void> {
  const { db } = ctx.seed;
  const stripePersonas = getStripePersonas(ctx.seed.stack?.name ?? 'beabee');
  const log = ctx.log ?? (() => {});
  // Stripe only takes SEPA Direct Debit in euros
  const { currencyCode } = await ctx.client.content.get('general');
  const results = await Promise.allSettled(
    stripePersonas.map(async (stripePersona) => {
      const { id, email } = stripePersona.persona;
      const { iban, startedDaysAgo } = stripePersona.contributor;
      if (iban && currencyCode !== 'EUR') {
        log(`${email}: skipped, SEPA needs the currency EUR`);
        return;
      }
      if (
        await db.getRepository(ContactContribution).existsBy({
          contactId: id,
          provider: PaymentProviderName.Stripe,
        })
      ) {
        log(`${email}: already contributes through Stripe`);
        return;
      }
      // Left by a run without Stripe
      if (await db.getRepository(Contact).existsBy({ id })) {
        await ctx.client.contact.delete(id);
      }
      log(`${email}: creating, with ${startedDaysAgo ?? 0} days of payments`);
      const started = Date.now();
      try {
        await createStripePersona(ctx, stripePersona);
      } catch (error) {
        log(`${email}: failed`);
        throw error;
      }
      log(
        `${email}: ready after ${Math.round((Date.now() - started) / 1000)}s`
      );
    })
  );
  const errors = results.flatMap((result) =>
    result.status === 'rejected' ? [result.reason] : []
  );
  if (errors.length) {
    throw new AggregateError(errors, 'Some Stripe personas failed');
  }
}

export const devScenario: Scenario = {
  description:
    'Data for working by hand: a login per contribution state, contacts, callouts with responses and images, notices, the organisation with its logo and the join flow',
  personas: (stack) => Object.values(getPersonas(stack)),
  apply: applyDevScenario,
  stripe: applyDevStripe,
};
