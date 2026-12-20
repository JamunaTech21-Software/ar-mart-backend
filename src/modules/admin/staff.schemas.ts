import { z } from 'zod';

import type { AdminUser } from '../../generated/prisma/client.js';
import { PhoneSchema } from '../../lib/phone.js';
import { Email, Name } from '../auth/auth.schemas.js';
import { isDisabledSample } from './sample-accounts.js';

const Role = z.enum(['OWNER', 'STORE_MANAGER']);

export const StaffIdParams = z.object({ id: z.coerce.number().int().positive() });

export const CreateStaffBody = z.object({
  name: Name,
  email: Email.refine((email) => !isDisabledSample(email), 'This is a sample account'),
  phone: PhoneSchema,
  role: Role,
});

export const UpdateStaffBody = z
  .object({
    name: Name.optional(),
    phone: PhoneSchema.optional(),
    role: Role.optional(),
    isActive: z.boolean().optional().meta({ description: 'false = cannot sign in any more' }),
  })
  .refine((body) => Object.values(body).some((v) => v !== undefined), 'Nothing to change');

export const StaffSchema = z
  .object({
    id: z.number().int(),
    name: z.string().meta({ example: 'Sample Manager' }),
    email: z.string().meta({ example: 'manager@example.com' }),
    phone: z.string().meta({ example: '01700000002' }),
    role: Role,
    isActive: z.boolean(),
    hasPassword: z
      .boolean()
      .meta({ description: 'false = invited, has not chosen a password yet' }),
    isYou: z.boolean().meta({ description: 'The signed-in owner' }),
    lastLoginAt: z.iso.datetime().nullable(),
    createdAt: z.iso.datetime(),
  })
  .meta({ id: 'Staff' });

export const PasswordLinkSchema = z
  .object({
    url: z.url().meta({
      description: 'Shown only in this answer. Give it to the person yourself; no email is sent',
      example: 'http://localhost:3000/admin/set-password?token=…',
    }),
    expiresAt: z.iso.datetime().meta({ description: '24 hours; works once' }),
  })
  .meta({ id: 'StaffPasswordLink' });

export const StaffCreatedSchema = z
  .object({ staff: StaffSchema, passwordLink: PasswordLinkSchema })
  .meta({ id: 'StaffCreated' });

export const toStaff = (a: AdminUser, youId: number): z.infer<typeof StaffSchema> => ({
  id: a.id,
  name: a.name,
  email: a.email,
  phone: a.phone,
  role: a.role,
  isActive: a.isActive,
  hasPassword: a.passwordHash !== null,
  isYou: a.id === youId,
  lastLoginAt: a.lastLoginAt?.toISOString() ?? null,
  createdAt: a.createdAt.toISOString(),
});
