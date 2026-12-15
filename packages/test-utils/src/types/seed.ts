import type {
  CalloutAccess,
  NewsletterStatus,
  PaymentStatus,
  PaymentType,
  RoleType,
  SetCalloutSlideSchema,
} from '@beabee/beabee-common';
import type { Callout, Contact, Payment } from '@beabee/core/models';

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

export interface ContactFactoryOptions {
  persona: Persona;
  roles?: { type: RoleType; expires?: Date | null }[];
  newsletter?: { status: NewsletterStatus; groups: string[] };
}

export interface PaymentFactoryOptions {
  id: string;
  contactId: string;
  amount: number;
  chargeDate: Date;
  status?: PaymentStatus;
  type?: PaymentType;
}

export interface CalloutFactoryOptions {
  id: string;
  slug: string;
  slides: SetCalloutSlideSchema[];
  access?: CalloutAccess;
  starts?: Date | null;
  expires?: Date | null;
  image?: string;
  variant: {
    id: string;
    title: string;
    excerpt: string;
    slideNavigation?: Record<
      string,
      { nextText: string; prevText: string; submitText: string }
    >;
  };
}

/** The factories bound to one connection, see `createSeeder` */
export interface Seeder {
  /** The connection the factories write through, for rows without a factory */
  db: EntityManager;
  contact(options: ContactFactoryOptions): Promise<Contact>;
  callout(options: CalloutFactoryOptions): Promise<Callout>;
  payment(options: PaymentFactoryOptions): Promise<Payment>;
}

/** A named set of data that `seed apply` writes to a stack's database */
export interface Scenario {
  description: string;
  /** The personas it creates, listed by `seed list` */
  personas: Persona[];
  /** Writes the data; applying it again updates the same rows */
  apply(seed: Seeder): Promise<void>;
}
