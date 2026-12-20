import { hash, verify } from '@node-rs/argon2';

import { config } from '../../config/env.js';
import type { Customer, PrismaClient } from '../../generated/prisma/client.js';
import { AppError, conflict, ErrorCode } from '../../lib/http/errors.js';
import { keyedHash, randomToken } from '../../lib/secure-token.js';
import { sendEmail } from '../messaging/email.service.js';
import { revokeAllSessions } from './session.service.js';

type Db = Pick<PrismaClient, 'customer' | 'passwordResetToken' | 'refreshToken' | '$transaction'>;

/** argon2id with the library defaults (19 MiB, 2 passes): the OWASP minimum. */
export const hashPassword = (password: string) => hash(password);
export const verifyPassword = (passwordHash: string, password: string) =>
  verify(passwordHash, password);
const RESET_TTL_MS = 60 * 60_000;
const hashResetToken = (token: string) => keyedHash(config.jwt.refreshSecret, `reset:${token}`);
/** Compared against when the email is unknown, so both cases take the same time. */
let dummyHash: Promise<string> | null = null;

/** Spends the same time as a real check, so an unknown email cannot be told from a wrong password. */
export async function verifyAgainstNothing(password: string): Promise<void> {
  dummyHash ??= hashPassword('not-a-real-password-0000');
  await verify(await dummyHash, password);
}

const invalidCredentials = () =>
  new AppError(401, ErrorCode.INVALID_CREDENTIALS, 'The email or password is not correct');
const blocked = () =>
  new AppError(403, ErrorCode.ACCOUNT_BLOCKED, 'This account is blocked. Please contact us.');

export async function registerWithEmail(
  db: Db,
  input: { name: string; email: string; password: string },
): Promise<Customer> {
  const existing = await db.customer.findUnique({
    where: { email: input.email },
    select: { id: true },
  });
  if (existing) throw conflict('An account with this email already exists. Sign in instead');
  return db.customer.create({
    data: {
      name: input.name,
      email: input.email,
      passwordHash: await hashPassword(input.password),
    },
  });
}

export async function loginWithEmail(
  db: Db,
  input: { email: string; password: string },
): Promise<Customer> {
  const customer = await db.customer.findUnique({ where: { email: input.email } });
  if (!customer?.passwordHash) {
    await verifyAgainstNothing(input.password);
    throw invalidCredentials();
  }
  if (!(await verify(customer.passwordHash, input.password))) throw invalidCredentials();
  if (customer.status !== 'ACTIVE') throw blocked();
  return customer;
}

/** Always "sent" for the caller; only an existing account gets a link (1 hour, single use). */
export async function requestPasswordReset(db: Db, email: string, now = new Date()): Promise<void> {
  const customer = await db.customer.findUnique({
    where: { email },
    select: { id: true, name: true, status: true },
  });
  if (customer?.status !== 'ACTIVE') return;
  const token = randomToken();
  await db.passwordResetToken.create({
    data: {
      customerId: customer.id,
      tokenHash: hashResetToken(token),
      expiresAt: new Date(now.getTime() + RESET_TTL_MS),
    },
  });
  const link = `${config.storefrontUrl}/account/reset-password?token=${token}`;
  await sendEmail(
    email,
    'Reset your AR Mart password',
    `Hello ${customer.name},\n\nOpen this link within 1 hour to choose a new password:\n${link}\n\nIf you did not ask for this, ignore this email.`,
  );
}

/** Sets the new password, uses up the link and signs the customer out everywhere. */
export async function resetPassword(
  db: Db,
  input: { token: string; password: string },
  now = new Date(),
): Promise<void> {
  const row = await db.passwordResetToken.findUnique({
    where: { tokenHash: hashResetToken(input.token) },
  });
  if (!row || row.usedAt || row.expiresAt <= now) {
    throw new AppError(
      400,
      ErrorCode.TOKEN_INVALID,
      'This reset link is invalid or has expired. Please ask for a new one',
    );
  }
  const passwordHash = await hashPassword(input.password);
  await db.$transaction(async (tx) => {
    const used = await tx.passwordResetToken.updateMany({
      where: { id: row.id, usedAt: null },
      data: { usedAt: now },
    });
    if (used.count !== 1)
      throw new AppError(400, ErrorCode.TOKEN_INVALID, 'This reset link has already been used');
    await tx.passwordResetToken.updateMany({
      where: { customerId: row.customerId, usedAt: null },
      data: { usedAt: now },
    });
    await tx.customer.update({ where: { id: row.customerId }, data: { passwordHash } });
    await revokeAllSessions(tx, row.customerId, now);
  });
}
