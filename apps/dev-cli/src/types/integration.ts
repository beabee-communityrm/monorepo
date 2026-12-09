/** An integration that `stack up --integrations` enables */
export interface Integration {
  /** Settings it can't start without; `stack up` stops if its `env.local` section doesn't set them */
  required: string[];
  /** Settings it always gets, whatever `env.local` says */
  set?: Record<string, string>;
  /** Payment methods it adds to the join form */
  paymentMethods?: string[];
}

/** `env.local`: the settings for every stack, and a section per integration */
export interface LocalSettings {
  shared: NodeJS.Dict<string>;
  sections: Record<string, NodeJS.Dict<string>>;
}
