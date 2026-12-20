import type { z } from 'zod';

import type { AdminUser, Prisma, PrismaClient } from '../../generated/prisma/client.js';
import { conflict, notFound } from '../../lib/http/errors.js';
import { createPasswordLink } from './admin-password.service.js';
import { revokeAdminSessions } from './admin-session.service.js';
import { isDisabledSample } from './sample-accounts.js';
import type { CreateStaffBody, UpdateStaffBody } from './staff.schemas.js';

/** Staff accounts, managed by the owner (plan.md P5-BE-07). Never deleted, only deactivated. */
type Db = PrismaClient;
type Tx = Prisma.TransactionClient;

const LINK_TTL_MS = 24 * 3_600_000;

export const listStaff = (db: Pick<Db, 'adminUser'>): Promise<AdminUser[]> =>
  db.adminUser.findMany({ orderBy: { id: 'asc' } });

const voidLinks = (tx: Tx, adminId: number, now: Date) =>
  tx.adminPasswordToken.updateMany({ where: { adminId, usedAt: null }, data: { usedAt: now } });

/** A fresh link; the ones before it stop working. */
async function newLink(tx: Tx, adminId: number, now: Date) {
  await voidLinks(tx, adminId, now);
  return {
    url: await createPasswordLink(tx, adminId, LINK_TTL_MS, now),
    expiresAt: new Date(now.getTime() + LINK_TTL_MS).toISOString(),
  };
}

export async function createStaff(
  db: Db,
  input: z.output<typeof CreateStaffBody>,
  now = new Date(),
) {
  try {
    return await db.$transaction(async (tx) => {
      const staff = await tx.adminUser.create({ data: input });
      return { staff, passwordLink: await newLink(tx, staff.id, now) };
    });
  } catch (error) {
    if ((error as { code?: unknown } | null)?.code === 'P2002') {
      throw conflict('A staff account with this email already exists');
    }
    throw error;
  }
}

/**
 * Someone must always be able to manage the shop. Locks the staff rows first, so two owners who
 * remove each other at the same moment are handled one after the other. An invited owner without a
 * password does not count: they cannot sign in yet.
 */
async function keepAnOwner(tx: Tx, changedId: number): Promise<void> {
  const owners = await tx.$queryRaw<{ id: number; email: string }[]>`
    SELECT id, email FROM admin_users
    WHERE role = 'OWNER' AND isActive = TRUE AND passwordHash IS NOT NULL
    ORDER BY id FOR UPDATE`;
  const usable = owners.filter((o) => !isDisabledSample(o.email));
  if (usable.some((o) => o.id === changedId) && usable.length === 1) {
    throw conflict('This is the only owner who can sign in. Make someone else an owner first');
  }
}

export function updateStaff(
  db: Db,
  id: number,
  input: z.output<typeof UpdateStaffBody>,
  now = new Date(),
): Promise<AdminUser> {
  return db.$transaction(async (tx) => {
    if (input.isActive === false || input.role === 'STORE_MANAGER') await keepAnOwner(tx, id);
    const before = await tx.adminUser.findUnique({ where: { id } });
    if (!before) throw notFound('Staff member not found');
    const staff = await tx.adminUser.update({
      where: { id },
      data: {
        ...(input.name === undefined ? {} : { name: input.name }),
        ...(input.phone === undefined ? {} : { phone: input.phone }),
        ...(input.role === undefined ? {} : { role: input.role }),
        ...(input.isActive === undefined ? {} : { isActive: input.isActive }),
      },
    });
    const off = !staff.isActive;
    if (off) {
      await revokeAdminSessions(tx, id, null, now);
      await voidLinks(tx, id, now);
    }
    // Codes already sent to the old number must not work either.
    if (off || staff.phone !== before.phone) {
      await tx.adminLoginCode.updateMany({
        where: { adminId: id, consumedAt: null },
        data: { consumedAt: now },
      });
    }
    return staff;
  });
}

/** For an expired invitation, or a staff member who cannot use "Forgot?". */
export function renewPasswordLink(db: Db, id: number, now = new Date()) {
  return db.$transaction(async (tx) => {
    const staff = await tx.adminUser.findUnique({ where: { id } });
    if (!staff) throw notFound('Staff member not found');
    if (!staff.isActive) throw conflict('This account is deactivated. Activate it first');
    return newLink(tx, id, now);
  });
}
