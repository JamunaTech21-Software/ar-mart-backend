import { z } from 'zod';

import type { AdminRole } from '../../generated/prisma/client.js';
import { Email } from '../auth/auth.schemas.js';
import { PERMISSIONS, ROLE_PERMISSIONS } from './permissions.js';

/** Longer than the customers' minimum: these accounts can see every order. */
export const StaffPassword = z
  .string()
  .min(10, 'Use at least 10 characters')
  .max(128, 'Use at most 128 characters')
  .meta({ example: 'my-long-secret-123' });
const CurrentPassword = z.string().min(1, 'Enter your password').max(128);
const ChallengeId = z
  .uuid({ error: 'Please sign in again' })
  .meta({ description: 'From POST /admin/auth/login' });

export const AdminLoginBody = z.object({
  email: Email,
  password: CurrentPassword,
  remember: z
    .boolean()
    .default(false)
    .meta({ description: '"Keep me signed in on this device" (PDF 11)' }),
});
export const AdminVerifyBody = z.object({
  challengeId: ChallengeId,
  code: z
    .string()
    .regex(/^\d{6}$/, 'Enter the 6-digit code')
    .meta({ example: '482915' }),
});
export const AdminResendBody = z.object({ challengeId: ChallengeId });
export const AdminForgotPasswordBody = z.object({ email: Email });
export const AdminSetPasswordBody = z.object({
  token: z.string().min(20).max(200).meta({ description: 'From the link (?token=…)' }),
  password: StaffPassword,
});
export const AdminChangePasswordBody = z.object({
  currentPassword: CurrentPassword,
  newPassword: StaffPassword,
});

export const AdminChallengeSchema = z
  .object({
    challengeId: z.uuid(),
    phoneHint: z.string().meta({ example: '017•••••678' }),
    expiresAt: z.iso.datetime().meta({ description: 'The code works until then (5 minutes)' }),
    resendAt: z.iso.datetime().meta({ description: '"Send again" works from then (60 seconds)' }),
  })
  .meta({ id: 'AdminChallenge', description: 'A code was sent by SMS; nobody is signed in yet' });

export const AdminMeSchema = z
  .object({
    id: z.number().int(),
    name: z.string().meta({ example: 'Sample Owner' }),
    email: z.string().meta({ example: 'owner@example.com' }),
    role: z.enum(['OWNER', 'STORE_MANAGER']),
    permissions: z.array(z.enum(PERMISSIONS)).meta({
      description: 'Areas this person may use. Only the owner has `settings` and `staff`',
    }),
  })
  .meta({ id: 'AdminMe', description: 'The signed-in staff member' });

export const AdminLoginSchema = z
  .discriminatedUnion('signedIn', [
    z.object({ signedIn: z.literal(true), admin: AdminMeSchema }),
    AdminChallengeSchema.extend({ signedIn: z.literal(false) }).meta({
      id: 'AdminLoginCodeSent',
      description: 'Only when the SMS code is switched on: continue with /admin/auth/verify',
    }),
  ])
  .meta({ id: 'AdminLogin' });

export const toAdminMe = (a: {
  id: number;
  name: string;
  email: string;
  role: AdminRole;
}): z.infer<typeof AdminMeSchema> => ({
  id: a.id,
  name: a.name,
  email: a.email,
  role: a.role,
  permissions: [...ROLE_PERMISSIONS[a.role]],
});
