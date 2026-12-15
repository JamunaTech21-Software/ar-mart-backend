import type { Response } from 'express';

import type { Customer, PrismaClient } from '../../generated/prisma/client.js';
import { AppError, badRequest, conflict, ErrorCode, unauthorized } from '../../lib/http/errors.js';
import { hashPassword, verifyPassword } from '../auth/password.service.js';
import { type ClientMeta, revokeAllSessions, startSession } from '../auth/session.service.js';

type Db = Pick<PrismaClient, 'customer' | 'refreshToken'>;

export async function activeCustomer(
  db: Pick<PrismaClient, 'customer'>,
  id: number,
): Promise<Customer> {
  const customer = await db.customer.findUnique({ where: { id } });
  if (customer?.status !== 'ACTIVE') throw unauthorized();
  return customer;
}

/** PATCH /me: name and email. */
export async function updateProfile(
  db: Db,
  customerId: number,
  input: { name?: string | undefined; email?: string | null | undefined },
): Promise<Customer> {
  const customer = await activeCustomer(db, customerId);
  if (input.email === null && customer.phone === null) {
    throw badRequest('Keep an email address: it is how you sign in');
  }
  if (input.email && input.email !== customer.email) {
    const taken = await db.customer.findUnique({
      where: { email: input.email },
      select: { id: true },
    });
    if (taken) throw conflict('Another account already uses this email');
  }
  return db.customer.update({
    where: { id: customerId },
    data: {
      ...(input.name !== undefined ? { name: input.name } : {}),
      ...(input.email !== undefined ? { email: input.email } : {}),
    },
  });
}

/**
 * POST /me/password: set a first password (phone accounts with an email) or change it (needs the
 * current one). Other devices are signed out; this one gets fresh cookies.
 */
export async function changePassword(
  db: Db,
  res: Response,
  customerId: number,
  input: { currentPassword?: string | undefined; newPassword: string },
  meta: ClientMeta,
): Promise<Customer> {
  const customer = await activeCustomer(db, customerId);
  if (customer.email === null) {
    throw badRequest('Add an email address first: the password is used with your email');
  }
  if (customer.passwordHash !== null) {
    const ok =
      input.currentPassword !== undefined &&
      (await verifyPassword(customer.passwordHash, input.currentPassword));
    // 400, not 401: a 401 would make the storefront try to refresh the session.
    if (!ok)
      throw new AppError(
        400,
        ErrorCode.INVALID_CREDENTIALS,
        'Your current password is not correct',
      );
  }
  const updated = await db.customer.update({
    where: { id: customerId },
    data: { passwordHash: await hashPassword(input.newPassword) },
  });
  await revokeAllSessions(db, customerId);
  await startSession(db, res, customerId, meta);
  return updated;
}
