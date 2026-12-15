import type { NextFunction, Request, Response } from 'express';

import { readCookie } from '../../lib/http/cookies.js';
import { unauthorized } from '../../lib/http/errors.js';
import { ACCESS_COOKIE, verifyAccessToken } from './session.service.js';

declare module 'express-serve-static-core' {
  interface Request {
    /** Set by requireCustomer / optionalCustomer for a signed-in customer. */
    customerId?: number;
  }
}

/**
 * Routes for signed-in customers only. A missing or expired access token → 401 UNAUTHORIZED;
 * the storefront then calls POST /auth/refresh once and retries. Answers are marked no-store.
 */
export async function requireCustomer(
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> {
  // A customer's own data must never be kept by a browser cache, CDN or proxy.
  res.set('Cache-Control', 'private, no-store');
  const token = readCookie(req, ACCESS_COOKIE);
  const customerId = token ? await verifyAccessToken(token) : null;
  if (customerId === null) {
    next(unauthorized());
    return;
  }
  req.customerId = customerId;
  next();
}

/**
 * Guests or customers (the cart). No login cookie → guest. A login cookie whose token expired or
 * is invalid → 401, so the storefront refreshes and retries instead of showing the guest cart.
 */
export async function optionalCustomer(
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> {
  res.set('Cache-Control', 'private, no-store');
  const token = readCookie(req, ACCESS_COOKIE);
  if (!token) {
    next();
    return;
  }
  const customerId = await verifyAccessToken(token);
  if (customerId === null) {
    next(unauthorized('Your session has expired'));
    return;
  }
  req.customerId = customerId;
  next();
}

/** The signed-in customer's id (use after requireCustomer). */
export function customerIdOf(req: Request): number {
  if (req.customerId === undefined) throw unauthorized();
  return req.customerId;
}
