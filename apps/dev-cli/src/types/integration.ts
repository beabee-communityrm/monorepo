/** An integration that `stack up --integrations` enables */
export interface Integration {
  /** The prefix of its settings in `@beabee/core`'s config, e.g. `BEABEE_MAPTILER_` */
  prefix: string;
  /** Settings it always gets, whatever `env.local` says */
  set?: Record<string, string>;
  /** Payment methods it adds to the join form */
  paymentMethods?: string[];
}
