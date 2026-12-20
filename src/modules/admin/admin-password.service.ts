import { config } from '../../config/env.js';
import type { AdminUser, Prisma, PrismaClient } from '../../generated/prisma/client.js';
import { AppError, ErrorCode, validationError } from '../../lib/http/errors.js';
import { keyedHash, randomToken } from '../../lib/secure-token.js';
import { hashPassword, verifyPassword } from '../auth/password.service.js';
import { sendEmail } from '../messaging/email.service.js';
import { revokeAdminSessions } from './admin-session.service.js';
import { isDisabledSample } from './sample-accounts.js';

type Tables = 'adminUser' | 'adminPasswordToken' | 'adminSession' | 'adminLoginCode';
type Db = Pick<PrismaClient, Tables | '$transaction'>;
type Tx = Pick<Prisma.TransactionClient, Tables>;

const RESET_TTL_MS = 30 * 60_000;
const hashToken = (token: string) => keyedHash(config.jwt.refreshSecret, `admin-password:${token}`);

/** A one-time link to the page where a staff member chooses a password. */
export async function createPasswordLink(
  db: Pick<PrismaClient, 'adminPasswordToken'>,
  adminId: number,
  ttlMs: number,
  now = new Date(),
): Promise<string> {
  const token = randomToken();
  await db.adminPasswordToken.create({
    data: { adminId, tokenHash: hashToken(token), expiresAt: new Date(now.getTime() + ttlMs) },
  });
  return `${config.storefrontUrl}/admin/set-password?token=${token}`;
}

/** "Forgot?" (PDF 11). The caller always gives the same answer; only an active account gets a link. */
export async function forgotAdminPassword(db: Db, email: string, now = new Date()): Promise<void> {
  const admin = await db.adminUser.findUnique({ where: { email } });
  if (!admin?.isActive || isDisabledSample(email)) return;
  const link = await createPasswordLink(db, admin.id, RESET_TTL_MS, now);
  await sendEmail(
    email,
    'Choose a new AR Mart admin password',
    `Hello ${admin.name},\n\nOpen this link within 30 minutes to choose a new password:\n${link}\n\nIf you did not ask for this, ignore this email.`,
  );
}

/** New password: also ends other sessions, sign-ins waiting for a code, and unused links. */
async function storePassword(
  tx: Tx,
  adminId: number,
  passwordHash: string,
  keepSessionId: string | null,
  now: Date,
) {
  await tx.adminUser.update({ where: { id: adminId }, data: { passwordHash } });
  await tx.adminPasswordToken.updateMany({
    where: { adminId, usedAt: null },
    data: { usedAt: now },
  });
  await tx.adminLoginCode.updateMany({
    where: { adminId, consumedAt: null },
    data: { consumedAt: now },
  });
  await revokeAdminSessions(tx, adminId, keepSessionId, now);
}

/** Sets the password from a link (forgotten password, or the first one of new staff). */
export async function setAdminPassword(
  db: Db,
  input: { token: string; password: string },
  now = new Date(),
): Promise<void> {
  const invalid = () =>
    new AppError(
      400,
      ErrorCode.TOKEN_INVALID,
      'This link is invalid or has expired. Please ask for a new one',
    );
  const row = await db.adminPasswordToken.findUnique({
    where: { tokenHash: hashToken(input.token) },
  });
  if (!row || row.usedAt || row.expiresAt <= now) throw invalid();
  const admin = await db.adminUser.findUnique({ where: { id: row.adminId } });
  if (!admin?.isActive) throw invalid();

  const passwordHash = await hashPassword(input.password);
  await db.$transaction(async (tx) => {
    const used = await tx.adminPasswordToken.updateMany({
      where: { id: row.id, usedAt: null },
      data: { usedAt: now },
    });
    if (used.count !== 1) throw invalid();
    await storePassword(tx, admin.id, passwordHash, null, now);
  });
}

/** A signed-in staff member changes their own password; this device stays signed in. */
export async function changeAdminPassword(
  db: Db,
  admin: Pick<AdminUser, 'id' | 'passwordHash'>,
  sessionId: string,
  input: { currentPassword: string; newPassword: string },
  now = new Date(),
): Promise<void> {
  const correct =
    admin.passwordHash !== null &&
    (await verifyPassword(admin.passwordHash, input.currentPassword));
  if (!correct) {
    // 400, not 401: the frontend answers a 401 by refreshing the session.
    throw new AppError(400, ErrorCode.INVALID_CREDENTIALS, 'Your current password is not correct');
  }
  if (input.currentPassword === input.newPassword) {
    throw validationError([
      { location: 'body', path: 'newPassword', message: 'Choose a password you do not use now' },
    ]);
  }
  const passwordHash = await hashPassword(input.newPassword);
  await db.$transaction((tx) => storePassword(tx, admin.id, passwordHash, sessionId, now));
}
