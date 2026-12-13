import { timingSafeEqual } from 'node:crypto';

import cors from 'cors';
import type { Request, RequestHandler } from 'express';
import { rateLimit } from 'express-rate-limit';
import helmet from 'helmet';

import { config } from '../config/env.js';
import { forbidden, tooManyRequests } from '../lib/http/errors.js';

/**
 * CORS: only the frontend origins in CORS_ORIGINS may call the API from a browser.
 * Requests without an Origin header (curl, server-to-server, Next.js SSR) are allowed;
 * CORS only applies to browsers. Cookies are allowed (credentials) for sign-in sessions.
 */
export function corsMiddleware(allowed: readonly string[] = config.corsOrigins): RequestHandler {
  const allowedSet = new Set(allowed);
  return cors({
    origin(origin, callback) {
      if (origin === undefined || allowedSet.has(origin)) {
        callback(null, true);
      } else {
        callback(forbidden(`Origin ${origin} is not allowed`));
      }
    },
    credentials: true,
    methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
    exposedHeaders: ['X-Request-Id', 'RateLimit', 'RateLimit-Policy', 'Retry-After'],
    maxAge: 600,
  });
}

/**
 * Security headers. The API serves JSON and uploaded images; images must be loadable by the
 * storefront on another origin (Vercel), hence Cross-Origin-Resource-Policy: cross-origin.
 */
export function securityHeaders(): RequestHandler {
  return helmet({
    crossOriginResourcePolicy: { policy: 'cross-origin' },
    // No upgrade-insecure-requests: it breaks the docs page when opened over plain HTTP on a
    // non-localhost address (e.g. a LAN IP). HTTPS is enforced by the reverse proxy on the server.
    contentSecurityPolicy: { directives: { upgradeInsecureRequests: null } },
  });
}

function hasInternalKey(req: Request, key: string | null): boolean {
  const sent = req.get('x-internal-key');
  if (key === null || sent === undefined) return false;
  const a = Buffer.from(sent);
  const b = Buffer.from(key);
  return a.length === b.length && timingSafeEqual(a, b);
}

interface RateLimitOptions {
  windowMs: number;
  max: number;
  /** Requests with this X-Internal-Key value are not limited (Next.js SSR). */
  internalKey?: string | null;
}

/**
 * Per-client-IP rate limit. The general limiter covers /api; stricter ones (OTP, login) reuse
 * this with smaller numbers. Over the limit -> 429 TOO_MANY_REQUESTS in the standard error shape,
 * with standard RateLimit / Retry-After headers.
 */
export function rateLimiter(
  options: RateLimitOptions = { ...config.rateLimit, internalKey: config.internalApiKey },
): RequestHandler {
  const internalKey = options.internalKey ?? null;
  return rateLimit({
    windowMs: options.windowMs,
    limit: options.max,
    standardHeaders: 'draft-8',
    legacyHeaders: false,
    skip: (req) => req.method === 'OPTIONS' || hasInternalKey(req, internalKey),
    handler: (_req, _res, next) => {
      next(tooManyRequests());
    },
  });
}
