import type { ProviderObject } from './cleanup.ts';
import type { Stack, StackLocation, StackLogin } from './stack.ts';

/** A backend service with a provider account that holds contacts */
export type ContactService =
  'newsletter-service' | 'contact-sync-service' | 'idp';

/** An integration that `stack up --integrations` enables */
export interface Integration {
  /** The Compose profile of the services it needs */
  profile?: string;
  /** Settings it always gets, whatever `env.local` says; some depend on the stack */
  set?: Record<string, string> | ((stack: Stack) => Record<string, string>);
  /** Payment methods it adds to the join form */
  paymentMethods?: string[];
  /** Sets the stack up for it, before the scenario is written */
  setup?(ctx: IntegrationContext): Promise<void>;
  /** Brings the seeded data into it, after the scenario is written */
  seeded?(ctx: IntegrationContext, logins: StackLogin[]): Promise<void>;
  /**
   * The backend service whose provider account holds the stack's contacts,
   * which `sync remove-contacts` removes them from
   */
  removeContactsFrom?: ContactService;
  /** What the stack created in its account, which other stacks may share */
  findObjects?(
    stack: StackLocation,
    env: NodeJS.Dict<string>
  ): Promise<ProviderObject[]>;
}

/** What an integration's steps in `stack up` work with */
export interface IntegrationContext {
  stack: Stack;
  /** The stack's settings, as written to `.env` */
  env: NodeJS.Dict<string>;
  backendCli(...args: string[]): Promise<void>;
}

/** `env.local`: the settings for every stack, and a section per integration */
export interface LocalSettings {
  shared: NodeJS.Dict<string>;
  sections: Record<string, NodeJS.Dict<string>>;
}
