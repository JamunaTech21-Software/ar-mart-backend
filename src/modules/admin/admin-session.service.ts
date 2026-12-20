import { randomUUID } from 'node:crypto';

import type { CookieOptions, Request, Response } from 'express';
import { jwtVerify, SignJWT } from 'jose';

import { config } from '../../config/env.js';
import type { AdminSession, AdminUser, PrismaClient } from '../../generated/prisma/client.js';
import { durationMs } from '../../lib/duration.js';
import { readCookie } from '../../lib/http/cookies.js';
import { unauthorized } from '../../lib/http/errors.js';
import { keyedHash, randomToken } from '../../lib/secure-token.js';
import { clientMeta } from '../auth/session.service.js';

/**
 * Staff sessions (plan.md Phase 5), separate from customer sessions in every part: table, cookies
 * and token audience.
 * - `am_admin_access`: a 15-minute JWT naming the session. The session and the account are read from
 *   the database on every request, so signing out or deactivating someone works at once.
 * - `am_admin_refresh`: "<session id>.<secret>", sent only to /api/v1/admin/auth; swapped on every
 *   refresh. An old one coming back later means it was copied, and the session is ended.
 * "Keep me signed in": 30 days. Otherwise the cookies go when the browser closes, 12 hours at most.
 */
export const ADMIN_ACCESS_COOKIE = 'am_admin_access';
export const ADMIN_REFRESH_COOKIE = 'am_admin_refresh';
const REFRESH_PATH = '/api/v1/admin/auth';
const ISSUER = 'ar-mart-api';
const AUDIENCE = 'ar-mart-admin';
const REMEMBER_MS = 30 * 86_400_000;
const SHORT_MS = 12 * 3_600_000;
/** Two tabs refreshing at the same moment both send the same token; that is not theft. */
const REUSE_GRACE_MS = 20_000;

const accessMs = durationMs(config.jwt.accessTtl);
const accessKey = new TextEncoder().encode(config.jwt.accessSecret);
const hashRefresh = (secret: string) =>
  keyedHash(config.jwt.refreshSecret, `admin-refresh:${secret}`);

type Db = Pick<PrismaClient, 'adminSession' | 'adminUser'>;
type Session = Pick<AdminSession, 'id' | 'adminId' | 'remember' | 'expiresAt'>;

const baseCookie = (): CookieOptions => ({
  httpOnly: true,
  secure: config.cookies.secure,
  sameSite: config.cookies.adminSameSite,
});

async function setAccessCookie(res: Response, session: Session, now: Date): Promise<void> {
  const token = await new SignJWT({ sid: session.id })
    .setProtectedHeader({ alg: 'HS256' })
    .setSubject(String(session.adminId))
    .setIssuer(ISSUER)
    .setAudience(AUDIENCE)
    .setIssuedAt(Math.floor(now.getTime() / 1000))
    .setExpirationTime(Math.floor((now.getTime() + accessMs) / 1000))
    .sign(accessKey);
  res.cookie(ADMIN_ACCESS_COOKIE, token, { ...baseCookie(), path: '/', ...lifetime(session, now) });
}

function setRefreshCookie(res: Response, session: Session, secret: string, now: Date): void {
  res.cookie(ADMIN_REFRESH_COOKIE, `${session.id}.${secret}`, {
    ...baseCookie(),
    path: REFRESH_PATH,
    ...lifetime(session, now),
  });
}

/** Without maxAge the browser drops the cookie when it closes. */
const lifetime = (session: Session, now: Date): CookieOptions =>
  session.remember ? { maxAge: session.expiresAt.getTime() - now.getTime() } : {};

export function clearAdminCookies(res: Response): void {
  res.clearCookie(ADMIN_ACCESS_COOKIE, { ...baseCookie(), path: '/' });
  res.clearCookie(ADMIN_REFRESH_COOKIE, { ...baseCookie(), path: REFRESH_PATH });
}

/** After the SMS code: a new session on this device. */
export async function startAdminSession(
  db: Db,
  req: Request,
  res: Response,
  adminId: number,
  remember: boolean,
  now = new Date(),
): Promise<void> {
  const secret = randomToken();
  const meta = clientMeta(req);
  const session = await db.adminSession.create({
    data: {
      id: randomUUID(),
      adminId,
      tokenHash: hashRefresh(secret),
      remember,
      expiresAt: new Date(now.getTime() + (remember ? REMEMBER_MS : SHORT_MS)),
      ip: meta.ip ?? null,
      userAgent: meta.userAgent ?? null,
    },
  });
  await db.adminUser.update({ where: { id: adminId }, data: { lastLoginAt: now } });
  await setAccessCookie(res, session, now);
  setRefreshCookie(res, session, secret, now);
}

/** The account behind a session that is still valid, or null. */
async function liveAdmin(db: Db, session: AdminSession | null, now: Date) {
  if (!session || session.revokedAt || session.expiresAt <= now) return null;
  const admin = await db.adminUser.findUnique({ where: { id: session.adminId } });
  return admin?.isActive ? admin : null;
}

/** Who sent this request, from the access cookie; null = not signed in. */
export async function readAdminSession(
  db: Db,
  req: Request,
  now = new Date(),
): Promise<{ admin: AdminUser; sessionId: string } | null> {
  const token = readCookie(req, ADMIN_ACCESS_COOKIE);
  if (!token) return null;
  let sessionId: unknown;
  try {
    const { payload } = await jwtVerify(token, accessKey, {
      issuer: ISSUER,
      audience: AUDIENCE,
      algorithms: ['HS256'],
    });
    sessionId = payload.sid;
  } catch {
    return null;
  }
  if (typeof sessionId !== 'string') return null;
  const session = await db.adminSession.findUnique({ where: { id: sessionId } });
  const admin = await liveAdmin(db, session, now);
  return admin ? { admin, sessionId } : null;
}

/** The session named by the refresh cookie and the hash of the secret sent with it. */
async function presentedSession(db: Db, req: Request) {
  const [id, secret] = (readCookie(req, ADMIN_REFRESH_COOKIE) ?? '').split('.');
  if (!id || !secret) return null;
  const session = await db.adminSession.findUnique({ where: { id } });
  return session ? { session, hash: hashRefresh(secret) } : null;
}

/** POST /admin/auth/refresh. Throws 401 (cookies cleared) when the session is gone. */
export async function refreshAdminSession(
  db: Db,
  req: Request,
  res: Response,
  now = new Date(),
): Promise<AdminUser> {
  const fail = () => {
    clearAdminCookies(res);
    return unauthorized('Your session has ended, please sign in again');
  };
  const presented = await presentedSession(db, req);
  if (!presented) throw fail();
  const { session, hash } = presented;
  const admin = await liveAdmin(db, session, now);
  if (!admin) throw fail();

  const secret = randomToken();
  const swapped = await db.adminSession.updateMany({
    where: { id: session.id, tokenHash: hash, revokedAt: null },
    data: { tokenHash: hashRefresh(secret), previousTokenHash: hash, rotatedAt: now },
  });
  if (swapped.count === 1) {
    await setAccessCookie(res, session, now);
    setRefreshCookie(res, session, secret, now);
    return admin;
  }

  // Not the current token. Read again: another tab may have swapped it a moment ago. That tab's
  // answer already put the new refresh cookie in this browser, so only the access cookie is sent.
  const current = await db.adminSession.findUnique({ where: { id: session.id } });
  const justSwapped =
    current?.revokedAt === null &&
    current.previousTokenHash === hash &&
    current.rotatedAt !== null &&
    now.getTime() - current.rotatedAt.getTime() <= REUSE_GRACE_MS;
  if (!justSwapped) {
    await db.adminSession.updateMany({
      where: { id: session.id, revokedAt: null },
      data: { revokedAt: now },
    });
    throw fail();
  }
  await setAccessCookie(res, session, now);
  return admin;
}

/** POST /admin/auth/logout: ends the session on this device and clears the cookies. */
export async function endAdminSession(
  db: Db,
  req: Request,
  res: Response,
  now = new Date(),
): Promise<void> {
  const presented = await presentedSession(db, req);
  if (
    presented &&
    [presented.session.tokenHash, presented.session.previousTokenHash].includes(presented.hash)
  ) {
    await db.adminSession.updateMany({
      where: { id: presented.session.id, revokedAt: null },
      data: { revokedAt: now },
    });
  }
  clearAdminCookies(res);
}

/** Signs a staff member out on every device, or on every device but the one they are using. */
export async function revokeAdminSessions(
  db: Pick<PrismaClient, 'adminSession'>,
  adminId: number,
  keepSessionId: string | null,
  now = new Date(),
): Promise<void> {
  await db.adminSession.updateMany({
    where: { adminId, revokedAt: null, ...(keepSessionId ? { id: { not: keepSessionId } } : {}) },
    data: { revokedAt: now },
  });
}
