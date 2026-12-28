import type {NextFunction, Request, Response} from 'express';

import {TooManyRequestsError} from '../lib/errors.js';
import type {RateLimiter} from '../queues/rate-limit.js';

export function rateLimitMiddleware(
  limiter: RateLimiter,
  options: {keyPrefix: string; limit: number; windowSec: number},
) {
  return async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    const id = req.user?.id ?? req.ip ?? 'anon';
    const result = await limiter.hit(`${options.keyPrefix}:${id}`, options.limit, options.windowSec);
    res.setHeader('X-RateLimit-Remaining', String(result.remaining));
    if (!result.allowed) {
      throw new TooManyRequestsError('Too many requests', result.retryAfterSec);
    }
    next();
  };
}
