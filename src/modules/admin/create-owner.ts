import { z } from 'zod';

import type { PrismaClient } from '../../generated/prisma/client.js';
import { PhoneSchema } from '../../lib/phone.js';
import { Email, Name } from '../auth/auth.schemas.js';
import { hashPassword } from '../auth/password.service.js';
import { StaffPassword } from './admin-auth.schemas.js';
import { isDisabledSample } from './sample-accounts.js';

export const OwnerInput = z.object({
  name: Name,
  email: Email.refine((email) => !isDisabledSample(email), 'This is the sample account'),
  phone: PhoneSchema,
  password: StaffPassword,
});

type Db = Pick<PrismaClient, 'adminUser'>;

/** Sample accounts do not count in production: they cannot sign in there. */
export async function hasOwner(db: Db): Promise<boolean> {
  const owners = await db.adminUser.findMany({ where: { role: 'OWNER', isActive: true } });
  return owners.some((o) => !isDisabledSample(o.email));
}

export async function createOwner(db: Db, input: z.infer<typeof OwnerInput>): Promise<void> {
  const { password, ...data } = input;
  await db.adminUser.create({
    data: { ...data, role: 'OWNER', passwordHash: await hashPassword(password) },
  });
}
