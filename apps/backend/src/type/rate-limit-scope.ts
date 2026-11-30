import type { Request } from 'express';

export interface RateLimitScope {
  /** Limit by this key instead of the caller, with the guest limit */
  key?: (req: Request) => string;
  /** Limit only the requests this returns true for */
  when?: (req: Request) => boolean;
}
