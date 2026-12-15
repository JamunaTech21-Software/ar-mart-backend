import { config } from '../../config/env.js';
import type { Customer, PrismaClient } from '../../generated/prisma/client.js';
import { AppError, ErrorCode, tooManyRequests } from '../../lib/http/errors.js';
import { keyedHash, randomOtp } from '../../lib/secure-token.js';
import { sendSms } from '../messaging/sms.service.js';

/** Phone OTP rules (plan.md P2-BE-03, PDF 08). */
export const OTP_RULES = {
  ttlMs: 5 * 60_000,
  resendAfterMs: 60_000,
  maxPerHour: 5,
  maxAttempts: 5,
} as const;

type Db = Pick<PrismaClient, 'otpCode' | 'customer'>;
const hashCode = (phone: string, code: string) =>
  keyedHash(config.jwt.refreshSecret, `otp:${phone}:${code}`);
const seconds = (ms: number) => Math.max(1, Math.ceil(ms / 1000));

/**
 * Sends a new code. Always succeeds for a valid number (does not reveal whether it has an
 * account). Only the newest code is valid; asking again too soon → 429 with retryAfterSeconds.
 */
export async function requestOtp(db: Db, phone: string, ip: string | undefined, now = new Date()) {
  const last = await db.otpCode.findFirst({
    where: { phone, purpose: 'SIGN_IN' },
    orderBy: { createdAt: 'desc' },
    select: { createdAt: true },
  });
  const sinceLast = last ? now.getTime() - last.createdAt.getTime() : Infinity;
  if (sinceLast < OTP_RULES.resendAfterMs) {
    const retryAfterSeconds = seconds(OTP_RULES.resendAfterMs - sinceLast);
    throw tooManyRequests(
      `Please wait ${String(retryAfterSeconds)} seconds before asking for a new code`,
      { retryAfterSeconds },
    );
  }

  const hourAgo = new Date(now.getTime() - 3_600_000);
  const recent = await db.otpCode.findMany({
    where: { phone, purpose: 'SIGN_IN', createdAt: { gt: hourAgo } },
    orderBy: { createdAt: 'asc' },
    select: { createdAt: true },
  });
  const oldest = recent[0];
  if (recent.length >= OTP_RULES.maxPerHour && oldest) {
    const retryAfterSeconds = seconds(oldest.createdAt.getTime() + 3_600_000 - now.getTime());
    throw tooManyRequests('Too many codes for this number. Please try again later', {
      retryAfterSeconds,
    });
  }

  const code = randomOtp();
  await db.otpCode.updateMany({
    where: { phone, purpose: 'SIGN_IN', consumedAt: null },
    data: { consumedAt: now },
  });
  await db.otpCode.create({
    data: {
      phone,
      purpose: 'SIGN_IN',
      codeHash: hashCode(phone, code),
      expiresAt: new Date(now.getTime() + OTP_RULES.ttlMs),
      ip: ip ?? null,
    },
  });
  await sendSms(
    phone,
    `AR Mart: your code is ${code}. It expires in 5 minutes. Do not share it with anyone.`,
  );
  return {
    phone,
    expiresInSeconds: OTP_RULES.ttlMs / 1000,
    resendAfterSeconds: OTP_RULES.resendAfterMs / 1000,
  };
}

const expired = (message = 'This code has expired. Please ask for a new one') =>
  new AppError(400, ErrorCode.OTP_EXPIRED, message);

/**
 * Checks the code. Existing customer → signed in. New number: with `name` the account is created;
 * without it → 409 REGISTRATION_REQUIRED and the code stays valid for the Register step.
 */
export async function verifyOtp(
  db: Db,
  input: { phone: string; code: string; name?: string | undefined },
  now = new Date(),
): Promise<{ customer: Customer; isNewCustomer: boolean }> {
  const otp = await db.otpCode.findFirst({
    where: { phone: input.phone, purpose: 'SIGN_IN', consumedAt: null },
    orderBy: { createdAt: 'desc' },
  });
  if (!otp || otp.expiresAt <= now || otp.attempts >= OTP_RULES.maxAttempts) throw expired();

  if (otp.codeHash !== hashCode(input.phone, input.code)) {
    const attempts = otp.attempts + 1;
    await db.otpCode.update({ where: { id: otp.id }, data: { attempts } });
    const attemptsLeft = OTP_RULES.maxAttempts - attempts;
    if (attemptsLeft <= 0) throw expired('Too many wrong codes. Please ask for a new one');
    throw new AppError(400, ErrorCode.OTP_INVALID, 'The code is not correct', { attemptsLeft });
  }

  let customer = await db.customer.findUnique({ where: { phone: input.phone } });
  let isNewCustomer = false;
  if (!customer) {
    if (!input.name) {
      throw new AppError(
        409,
        ErrorCode.REGISTRATION_REQUIRED,
        'No account uses this number yet. Enter your name to register',
      );
    }
  }
  if (customer && customer.status !== 'ACTIVE') {
    throw new AppError(
      403,
      ErrorCode.ACCOUNT_BLOCKED,
      'This account is blocked. Please contact us.',
    );
  }

  // Use the code exactly once, even if two requests race.
  const used = await db.otpCode.updateMany({
    where: { id: otp.id, consumedAt: null },
    data: { consumedAt: now },
  });
  if (used.count !== 1) throw expired();

  if (!customer) {
    customer = await db.customer.create({
      data: { name: input.name ?? '', phone: input.phone, phoneVerifiedAt: now },
    });
    isNewCustomer = true;
  } else if (!customer.phoneVerifiedAt) {
    customer = await db.customer.update({
      where: { id: customer.id },
      data: { phoneVerifiedAt: now },
    });
  }
  return { customer, isNewCustomer };
}
