import config from '@beabee/core/config';
import { TooManyRequestsError } from '@beabee/core/errors';
import { log as mainLogger } from '@beabee/core/logging';
import type { RateLimitOptions } from '@beabee/core/type';
import { RateLimiterRes, rateLimiter } from '@beabee/core/utils';

import type { NextFunction, Request, Response } from 'express';

import type { RateLimitScope } from '#type/rate-limit-scope';

const log = mainLogger.child({ app: 'rate-limit-decorator' });

/**
 * Logically resets rate limiting for all in-memory limiters.
 * Delegates to the core rateLimiter.
 *
 * @param options.force - If true, the cache will be cleared even if not in dev mode.
 */
export async function clearRateLimiterCache(options: { force?: boolean } = {}) {
  await rateLimiter.clearCache(options);
}

/**
 * Applies rate limiting to the decorated controller method or class.
 *
 * Returns an Express middleware function configured with the provided options.
 *
 * @param options Configuration for guest and user rate limits.
 * @param scope Which requests to limit and by which key, by default all
 * requests by caller
 */
export function RateLimit(
  options: RateLimitOptions,
  scope: RateLimitScope = {}
) {
  // Get or create the specific limiter instances for these options
  const limiters = rateLimiter.getLimiters(options);

  // Return the actual middleware function
  return function rateLimitMiddleware(
    req: Request,
    res: Response,
    next: NextFunction
  ) {
    // Skip rate limiting in test mode and outside the scope
    if (config.disableRateLimit || (scope.when && !scope.when(req))) {
      return next();
    }

    const currentUser = req.user;
    let keyBase: string;
    let limiter;

    if (scope.key) {
      keyBase = scope.key(req);
      limiter = limiters.guest;
    } else if (currentUser) {
      keyBase = currentUser.id.toString();
      limiter = limiters.user;
    } else {
      keyBase = req.ip || 'unknown_ip';
      limiter = limiters.guest;
    }

    const key = rateLimiter.generateKey(keyBase);

    limiter
      .consume(key)
      .then(() => {
        next();
      })
      .catch((rejRes) => {
        if (rejRes instanceof RateLimiterRes) {
          const retryAfter = Math.ceil(rejRes.msBeforeNext / 1000);
          res.set('Retry-After', String(retryAfter));

          log.warning('Rate limit exceeded', {
            key: keyBase,
            retryAfter,
            msBeforeNext: rejRes.msBeforeNext,
            limiter: limiter === limiters.user ? 'user' : 'guest',
          });

          // Use routing-controllers error handling by throwing the error
          next(new TooManyRequestsError(retryAfter));
        } else {
          next(new Error('Internal server error during rate limiting.'));
        }
      });
  };
}
