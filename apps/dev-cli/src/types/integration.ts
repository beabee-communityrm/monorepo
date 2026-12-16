import type { Stack } from './stack.ts';

/** An integration that `stack up --integrations` enables */
export interface Integration {
  /** The Compose profile of the services it needs */
  profile?: string;
  /** Settings it always gets, whatever `env.local` says; some depend on the stack */
  set?: Record<string, string> | ((stack: Stack) => Record<string, string>);
  /** Payment methods it adds to the join form */
  paymentMethods?: string[];
}

/** `env.local`: the settings for every stack, and a section per integration */
export interface LocalSettings {
  shared: NodeJS.Dict<string>;
  sections: Record<string, NodeJS.Dict<string>>;
}
