import { randomUUID } from 'node:crypto';

import type { CookieOptions, Request, Response } from 'express';
import { jwtVerify, SignJWT } from 'jose';

import { config } from '../../config/env.js';
import type { PrismaClient } from '../../generated/prisma/client.js';
import { readCookie } from '../../lib/http/cookies.js';
import { AppError, ErrorCode, unauthorized } from '../../lib/http/errors.js';
import { durationMs } from '../../lib/duration.js';
import { keyedHash, randomToken } from '../../lib/secure-token.js';

/**
 * Sessions (plan.md Phase 2, P2-BE-05).
 * - Access token: a 15-minute JWT in the `am_access` cookie, sent with every API request.
 * - Refresh token: a random 30-day token in the `am_refresh` cookie, sent only to /api/v1/auth.
 *   Only its hash is stored. Every refresh swaps it for a new one (rotation). Using an old one
 *   again means it was copied: the whole family (all tokens from that login) is revoked.
 * Both cookies are HttpOnly and SameSite=Lax; Secure in production. The storefront reaches the
 * API through a Next.js rewrite on its own domain, so they are first-party cookies.
 */
export const ACCESS_COOKIE = 'am_access';
export const REFRESH_COOKIE = 'am_refresh';
const REFRESH_PATH = '/api/v1/auth';
const ISSUER = 'ar-mart-api';
const AUDIENCE = 'ar-mart-storefront';
/** Two tabs refreshing at the same moment both present the same token; that is not theft. */
const REUSE_GRACE_MS = 20_000;

const accessMs = durationMs(config.jwt.accessTtl);
const refreshMs = durationMs(config.jwt.refreshTtl);
const accessKey = new TextEncoder().encode(config.jwt.accessSecret);
const hashRefresh = (token: string) => keyedHash(config.jwt.refreshSecret, `refresh:${token}`);

type Db = Pick<PrismaClient, 'refreshToken' | 'customer'>;
export interface ClientMeta {
  ip: string | undefined;
  userAgent: string | undefined;
}
export const clientMeta = (req: Request): ClientMeta => ({
  ip: req.ip,
  userAgent: req.get('user-agent')?.slice(0, 255),
});

const baseCookie = (): CookieOptions => ({
  httpOnly: true,
  secure: config.cookies.secure,
  sameSite: config.cookies.sameSite,
});

export async function signAccessToken(customerId: number, now = new Date()): Promise<string> {
  return new SignJWT({})
    .setProtectedHeader({ alg: 'HS256' })
    .setSubject(String(customerId))
    .setIssuer(ISSUER)
    .setAudience(AUDIENCE)
    .setIssuedAt(Math.floor(now.getTime() / 1000))
    .setExpirationTime(Math.floor((now.getTime() + accessMs) / 1000))
    .sign(accessKey);
}

/** The customer id in a valid access token, or null (missing, expired, forged). */
export async function verifyAccessToken(token: string): Promise<number | null> {
  try {
    const { payload } = await jwtVerify(token, accessKey, {
      issuer: ISSUER,
      audience: AUDIENCE,
      algorithms: ['HS256'],
    });
    const id = Number(payload.sub);
    return Number.isInteger(id) && id > 0 ? id : null;
  } catch {
    return null;
  }
}

async function setCookies(res: Response, customerId: number, refreshToken: string): Promise<void> {
  res.cookie(ACCESS_COOKIE, await signAccessToken(customerId), {
    ...baseCookie(),
    path: '/',
    // The cookie outlives the token inside it (15 min) on purpose: an expired token still reaches
    // the API, which answers 401 so the storefront refreshes. If the browser dropped the cookie
    // instead, guest-or-customer routes (the cart) would silently treat the customer as a guest.
    maxAge: refreshMs,
  });
  res.cookie(REFRESH_COOKIE, refreshToken, {
    ...baseCookie(),
    path: REFRESH_PATH,
    maxAge: refreshMs,
  });
}

export function clearSessionCookies(res: Response): void {
  res.clearCookie(ACCESS_COOKIE, { ...baseCookie(), path: '/' });
  res.clearCookie(REFRESH_COOKIE, { ...baseCookie(), path: REFRESH_PATH });
}

async function issueRefreshToken(
  db: Db,
  customerId: number,
  familyId: string,
  meta: ClientMeta,
  now: Date,
) {
  const token = randomToken();
  await db.refreshToken.create({
    data: {
      customerId,
      familyId,
      tokenHash: hashRefresh(token),
      expiresAt: new Date(now.getTime() + refreshMs),
      ip: meta.ip ?? null,
      userAgent: meta.userAgent ?? null,
    },
  });
  return token;
}

/** After a successful login: new token family, both cookies, lastLoginAt. */
export async function startSession(
  db: Db,
  res: Response,
  customerId: number,
  meta: ClientMeta,
  now = new Date(),
): Promise<void> {
  const token = await issueRefreshToken(db, customerId, randomUUID(), meta, now);
  await db.customer.update({ where: { id: customerId }, data: { lastLoginAt: now } });
  await setCookies(res, customerId, token);
}

/**
 * POST /auth/refresh: swaps the refresh token for a new one and issues a new access token.
 * Returns the customer id; throws 401 (cookies cleared) when the session is gone.
 */
export async function rotateSession(
  db: Db,
  req: Request,
  res: Response,
  now = new Date(),
): Promise<number> {
  const presented = readCookie(req, REFRESH_COOKIE);
  const fail = (message = 'Your session has ended, please sign in again') => {
    clearSessionCookies(res);
    return unauthorized(message);
  };
  if (!presented) throw fail('Please sign in to continue');

  const row = await db.refreshToken.findUnique({ where: { tokenHash: hashRefresh(presented) } });
  if (!row || row.expiresAt <= now) throw fail();

  if (row.revokedAt) {
    // Concurrent refresh = revoked a moment ago by rotation, and the login is still alive.
    // Logout, password reset and theft detection revoke the whole family, so they never pass.
    const recent = now.getTime() - row.revokedAt.getTime() <= REUSE_GRACE_MS;
    const familyAlive =
      recent &&
      (await db.refreshToken.count({ where: { familyId: row.familyId, revokedAt: null } })) > 0;
    if (!familyAlive) {
      // An old token came back: assume it was stolen and end every session from that login.
      await db.refreshToken.updateMany({
        where: { familyId: row.familyId, revokedAt: null },
        data: { revokedAt: now },
      });
      throw fail();
    }
  }

  const customer = await db.customer.findUnique({
    where: { id: row.customerId },
    select: { status: true },
  });
  if (!customer) throw fail();
  if (customer.status !== 'ACTIVE') {
    await db.refreshToken.updateMany({
      where: { customerId: row.customerId, revokedAt: null },
      data: { revokedAt: now },
    });
    clearSessionCookies(res);
    throw new AppError(
      403,
      ErrorCode.ACCOUNT_BLOCKED,
      'This account is blocked. Please contact us.',
    );
  }

  if (!row.revokedAt) {
    // Only the first request revokes; a concurrent one (within the grace period) just gets its own token.
    await db.refreshToken.updateMany({
      where: { id: row.id, revokedAt: null },
      data: { revokedAt: now },
    });
  }
  const token = await issueRefreshToken(db, row.customerId, row.familyId, clientMeta(req), now);
  await setCookies(res, row.customerId, token);
  return row.customerId;
}

/** POST /auth/logout: revokes this login's refresh token (if any) and clears both cookies. */
export async function endSession(
  db: Db,
  req: Request,
  res: Response,
  now = new Date(),
): Promise<void> {
  const presented = readCookie(req, REFRESH_COOKIE);
  if (presented) {
    const row = await db.refreshToken.findUnique({ where: { tokenHash: hashRefresh(presented) } });
    if (row)
      await db.refreshToken.updateMany({
        where: { familyId: row.familyId, revokedAt: null },
        data: { revokedAt: now },
      });
  }
  clearSessionCookies(res);
}

/** Signs the customer out everywhere (after a password reset). */
export async function revokeAllSessions(
  db: Pick<PrismaClient, 'refreshToken'>,
  customerId: number,
  now = new Date(),
): Promise<void> {
  await db.refreshToken.updateMany({
    where: { customerId, revokedAt: null },
    data: { revokedAt: now },
  });
}
