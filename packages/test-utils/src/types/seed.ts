import type {
  CalloutResponseAnswersSlide,
  CalloutVariantData,
  ContentData,
  ContentId,
  NewsletterStatus,
  PaymentStatus,
  PaymentType,
  RoleType,
  SetCalloutSlideSchema,
} from '@beabee/beabee-common';
import type {
  Callout,
  CalloutResponse,
  Contact,
  ContactContribution,
  ContactPaymentAccount,
  Email,
  Notice,
  Payment,
} from '@beabee/core/models';
import type { OptionKey } from '@beabee/core/services/OptionsService';

import type { EntityManager } from 'typeorm';

import type { StripeSeedContext } from './stripe.ts';

/** A contact with a fixed ID and login, so tests and developers can rely on it */
export interface Persona {
  id: string;
  email: string;
  firstname: string;
  lastname: string;
  password: string;
  /** An API key as `<id>_<secret>`, the form clients send it in */
  apiKey?: string;
}

export interface ContactFactoryOptions extends Partial<Persona> {
  roles?: { type: RoleType; expires?: Date | null }[];
  newsletter?: { status: NewsletterStatus; groups: string[] };
  /** A base32 TOTP secret, to give the contact MFA */
  mfaSecret?: string;
  contribution?: Partial<
    Pick<
      ContactContribution,
      'provider' | 'period' | 'monthlyAmount' | 'payFee' | 'cancelledAt'
    >
  >;
  /** E.g. a Stripe customer, or a manual account with method `manual` */
  paymentAccounts?: (Pick<ContactPaymentAccount, 'provider'> &
    Partial<Pick<ContactPaymentAccount, 'customerId' | 'method'>>)[];
}

export interface PaymentFactoryOptions {
  id?: string;
  contactId: string;
  amount: number;
  chargeDate: Date;
  status?: PaymentStatus;
  type?: PaymentType;
}

/**
 * A slide; its title defaults to its ID, and it is the last slide unless
 * `navigation` says otherwise
 */
export type CalloutSlideFactoryOptions = Pick<
  SetCalloutSlideSchema,
  'id' | 'components'
> &
  Partial<Pick<SetCalloutSlideSchema, 'title' | 'navigation'>>;

export interface CalloutFactoryOptions extends Partial<
  Pick<
    Callout,
    | 'id'
    | 'slug'
    | 'access'
    | 'responseMode'
    | 'captcha'
    | 'starts'
    | 'expires'
    | 'hidden'
    | 'image'
    | 'sendResponseEmail'
  >
> {
  /** Defaults to one slide with one optional text question */
  slides?: CalloutSlideFactoryOptions[];
  /**
   * The default variant: title and excerpt default to the slug, the slide
   * buttons to Next, Back and Submit
   */
  variant?: Partial<CalloutVariantData>;
}

export interface CalloutResponseFactoryOptions {
  id?: string;
  calloutId: string;
  /** The response's number within its callout, unique per callout */
  number: number;
  answers: CalloutResponseAnswersSlide;
  contactId?: string | null;
}

export type NoticeFactoryOptions = Partial<
  Pick<
    Notice,
    'id' | 'name' | 'text' | 'buttonText' | 'url' | 'starts' | 'expires'
  >
>;

/** Option values as the app stores them: as text */
export type OptionsFactoryOptions = Partial<
  Record<OptionKey, string | number | boolean>
>;

/** An SVG image; its dimensions are what the app reports for it */
export interface ImageFactoryOptions {
  /** A UUID, which the image's ID takes with its `.svg` extension */
  id: string;
  svg: string;
  width: number;
  height: number;
}

export type EmailFactoryOptions = Pick<Email, 'subject' | 'body'> &
  Partial<Pick<Email, 'id' | 'templateId' | 'name' | 'fromName' | 'fromEmail'>>;

/** The stack a scenario is written to, for what lives outside its database */
export interface SeedStack {
  name: string;
  /** Whether the stack has Stripe, so the scenario's Stripe step will run */
  stripe: boolean;
  /** The stack's MinIO, where it keeps its images, as reached from the host */
  storage: {
    endpoint: string;
    region: string;
    bucket: string;
    accessKeyId: string;
    secretAccessKey: string;
  };
}

/** The factories bound to one connection, see `createSeeder` */
export interface Seeder {
  /** The connection the factories write through, for rows without a factory */
  db: EntityManager;
  /** The stack, when the seed is written to one rather than from a test */
  stack: SeedStack | undefined;
  contact(options: ContactFactoryOptions): Promise<Contact>;
  callout(options: CalloutFactoryOptions): Promise<Callout>;
  calloutResponse(
    options: CalloutResponseFactoryOptions
  ): Promise<CalloutResponse>;
  payment(options: PaymentFactoryOptions): Promise<Payment>;
  notice(options: NoticeFactoryOptions): Promise<Notice>;
  content<Id extends ContentId>(
    id: Id,
    data: Partial<ContentData<Id>>
  ): Promise<void>;
  options(options: OptionsFactoryOptions): Promise<void>;
  email(options: EmailFactoryOptions): Promise<Email>;
  /** Writes to the stack's storage, so needs `stack`; returns the image's path */
  image(options: ImageFactoryOptions): Promise<string>;
}

/** A contact's contribution state in the dev scenario, with its payments */
export interface ContributorState {
  options: ContactFactoryOptions;
  payments: { amount: number; monthsAgo: number; type?: PaymentType }[];
}

/** A callout of the dev scenario, with the answers of its nth response */
export interface DevCallout extends Required<
  Pick<
    CalloutFactoryOptions,
    'id' | 'slug' | 'access' | 'responseMode' | 'starts' | 'expires' | 'slides'
  >
> {
  title: string;
  excerpt: string;
  answer: (n: number) => CalloutResponseAnswersSlide;
}

/** A named set of data that `seed apply` writes to a stack's database */
export interface Scenario {
  description: string;
  /** The personas it creates on the named stack, listed by `seed list` */
  personas(stack: string): Persona[];
  /** Writes the data; applying it again updates the same rows */
  apply(seed: Seeder): Promise<void>;
  /**
   * Creates what Stripe holds, through the running stack's API, after
   * `apply`; only on a stack with Stripe. Applying it again keeps what exists
   */
  stripe?(ctx: StripeSeedContext): Promise<void>;
}
