import type { Request, RequestHandler } from 'express';
import { rateLimit } from 'express-rate-limit';

import { tooManyRequests } from './errors.js';

export const MIN = 60_000;

/**
 * A stricter limit for one endpoint (sign-in, writing reviews), on top of the general /api limit.
 * Per IP unless `key` says otherwise. Over the limit → 429 TOO_MANY_REQUESTS.
 */
export function limit(
  max: number,
  windowMs: number,
  key?: (req: Request) => string,
  opts: { onlySuccessful?: boolean; onlyFailed?: boolean } = {},
): RequestHandler {
  return rateLimit({
    windowMs,
    limit: max,
    standardHeaders: 'draft-8',
    legacyHeaders: false,
    ...(key ? { keyGenerator: key } : {}),
    // Count only requests that succeeded (e.g. orders placed, not rejected attempts).
    ...(opts.onlySuccessful ? { skipFailedRequests: true } : {}),
    // Count only failed requests (guessing), so normal use is never limited.
    ...(opts.onlyFailed ? { skipSuccessfulRequests: true } : {}),
    handler: (_req, _res, next) => {
      next(tooManyRequests('Too many attempts. Please wait a few minutes and try again'));
    },
  });
}
