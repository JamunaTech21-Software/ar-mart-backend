import { randomUUID } from 'node:crypto';

import { config } from '../../config/env.js';
import type { AdminUser, PrismaClient } from '../../generated/prisma/client.js';
import { AppError, ErrorCode, tooManyRequests } from '../../lib/http/errors.js';
import { keyedHash, randomOtp } from '../../lib/secure-token.js';
import { verifyAgainstNothing, verifyPassword } from '../auth/password.service.js';
import { sendSms } from '../messaging/sms.service.js';
import { isDisabledSample } from './sample-accounts.js';

/** The SMS code of the admin sign-in, used only with ADMIN_SMS_CODE=true (plan.md P5-BE-02, PDF 11). */
export const LOGIN_CODE_RULES = {
  ttlMs: 5 * 60_000,
  resendAfterMs: 60_000,
  maxAttempts: 5,
  /** Per account, all sign-ins together. */
  maxPerHour: 10,
  /** The password check counts for this long; after it "send again" means signing in again. */
  challengeMs: 15 * 60_000,
} as const;

type Db = Pick<PrismaClient, 'adminUser' | 'adminLoginCode'>;

const hashCode = (challengeId: string, code: string) =>
  keyedHash(config.jwt.refreshSecret, `admin-code:${challengeId}:${code}`);
const phoneHint = (phone: string) => `${phone.slice(0, 3)}•••••${phone.slice(-3)}`;
const secondsUntil = (at: number, now: Date) => Math.max(1, Math.ceil((at - now.getTime()) / 1000));

const expired = (message = 'This code has expired. Please ask for a new one') =>
  new AppError(400, ErrorCode.OTP_EXPIRED, message);
const signInAgain = () => expired('This sign-in has expired. Please enter your password again');
const deactivated = () =>
  new AppError(403, ErrorCode.ACCOUNT_BLOCKED, 'This account is deactivated. Ask the shop owner.');

async function sendCode(
  db: Db,
  admin: Pick<AdminUser, 'id' | 'phone'>,
  challengeId: string,
  remember: boolean,
  now: Date,
) {
  const recent = await db.adminLoginCode.findMany({
    where: { adminId: admin.id, createdAt: { gt: new Date(now.getTime() - 3_600_000) } },
    orderBy: { createdAt: 'asc' },
    select: { createdAt: true },
  });
  const oldest = recent[0];
  if (oldest && recent.length >= LOGIN_CODE_RULES.maxPerHour) {
    throw tooManyRequests('Too many codes for this account. Please try again later', {
      retryAfterSeconds: secondsUntil(oldest.createdAt.getTime() + 3_600_000, now),
    });
  }
  const code = randomOtp();
  const expiresAt = new Date(now.getTime() + LOGIN_CODE_RULES.ttlMs);
  await db.adminLoginCode.create({
    data: {
      challengeId,
      adminId: admin.id,
      codeHash: hashCode(challengeId, code),
      remember,
      expiresAt,
      createdAt: now,
    },
  });
  await sendSms(
    admin.phone,
    `AR Mart admin: your sign-in code is ${code}. It expires in 5 minutes. Do not share it with anyone.`,
  );
  return {
    challengeId,
    phoneHint: phoneHint(admin.phone),
    expiresAt: expiresAt.toISOString(),
    resendAt: new Date(now.getTime() + LOGIN_CODE_RULES.resendAfterMs).toISOString(),
  };
}

/**
 * Email and password. Returns who may be signed in now; with ADMIN_SMS_CODE=true it sends the code
 * instead and nobody is signed in yet.
 */
export async function startAdminLogin(
  db: Db,
  input: { email: string; password: string; remember: boolean },
  now = new Date(),
) {
  const found = await db.adminUser.findUnique({ where: { email: input.email } });
  const admin = found && !isDisabledSample(found.email) ? found : null;
  let correct = false;
  if (admin?.passwordHash) correct = await verifyPassword(admin.passwordHash, input.password);
  else await verifyAgainstNothing(input.password);
  if (!admin || !correct) {
    throw new AppError(401, ErrorCode.INVALID_CREDENTIALS, 'The email or password is not correct');
  }
  if (!admin.isActive) throw deactivated();
  if (!config.adminSmsCode) return { admin, challenge: null };
  return { admin, challenge: await sendCode(db, admin, randomUUID(), input.remember, now) };
}

const codesOf = (db: Db, challengeId: string) =>
  db.adminLoginCode.findMany({ where: { challengeId }, orderBy: { createdAt: 'asc' } });

/** "Send again": a new code for the same sign-in; the one before it stops working. */
export async function resendAdminCode(db: Db, challengeId: string, now = new Date()) {
  const codes = await codesOf(db, challengeId);
  const first = codes[0];
  const last = codes.at(-1);
  if (
    !first ||
    !last ||
    codes.some((c) => c.consumedAt) ||
    now.getTime() - first.createdAt.getTime() > LOGIN_CODE_RULES.challengeMs
  ) {
    throw signInAgain();
  }
  const resendAt = last.createdAt.getTime() + LOGIN_CODE_RULES.resendAfterMs;
  if (now.getTime() < resendAt) {
    const retryAfterSeconds = secondsUntil(resendAt, now);
    throw tooManyRequests(
      `Please wait ${String(retryAfterSeconds)} seconds before asking for a new code`,
      { retryAfterSeconds },
    );
  }
  const admin = await db.adminUser.findUnique({ where: { id: last.adminId } });
  if (!admin?.isActive) throw signInAgain();
  return sendCode(db, admin, challengeId, last.remember, now);
}

/** Step 2: the code. Returns who may be signed in now. */
export async function finishAdminLogin(
  db: Db,
  input: { challengeId: string; code: string },
  now = new Date(),
): Promise<{ admin: AdminUser; remember: boolean }> {
  const row = (await codesOf(db, input.challengeId)).at(-1);
  if (!row) throw signInAgain();

  // Count the try before comparing, in one statement: guesses sent at the same moment cannot
  // get more than 5 tries together.
  const counted = await db.adminLoginCode.updateMany({
    where: {
      id: row.id,
      consumedAt: null,
      expiresAt: { gt: now },
      attempts: { lt: LOGIN_CODE_RULES.maxAttempts },
    },
    data: { attempts: { increment: 1 } },
  });
  if (counted.count !== 1) throw expired();

  if (row.codeHash !== hashCode(input.challengeId, input.code)) {
    const attemptsLeft = LOGIN_CODE_RULES.maxAttempts - row.attempts - 1;
    if (attemptsLeft <= 0) throw expired('Too many wrong codes. Please ask for a new one');
    throw new AppError(400, ErrorCode.OTP_INVALID, 'The code is not correct', { attemptsLeft });
  }

  const used = await db.adminLoginCode.updateMany({
    where: { id: row.id, consumedAt: null },
    data: { consumedAt: now },
  });
  if (used.count !== 1) throw expired();

  const admin = await db.adminUser.findUnique({ where: { id: row.adminId } });
  if (!admin?.isActive) throw deactivated();
  return { admin, remember: row.remember };
}
