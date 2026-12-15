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
  Content,
  Notice,
  Payment,
} from '@beabee/core/models';
import type { OptionKey } from '@beabee/core/services/OptionsService';

import type { EntityManager } from 'typeorm';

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

/** The factories bound to one connection, see `createSeeder` */
export interface Seeder {
  /** The connection the factories write through, for rows without a factory */
  db: EntityManager;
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
  ): Promise<Content>;
  options(options: OptionsFactoryOptions): Promise<void>;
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
  /** The personas it creates, listed by `seed list` */
  personas: Persona[];
  /** Writes the data; applying it again updates the same rows */
  apply(seed: Seeder): Promise<void>;
}
