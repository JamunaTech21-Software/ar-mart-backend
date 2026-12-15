import { z } from 'zod';

import { PhoneSchema } from '../../lib/phone.js';

export const Name = z
  .string()
  .trim()
  .min(2, 'Enter your name')
  .max(100)
  .meta({ example: 'Rahima Akter' });
export const Email = z
  .email({ error: 'Enter a valid email address' })
  .max(191)
  .transform((v) => v.trim().toLowerCase())
  .meta({ example: 'rahima@example.com' });
export const NewPassword = z
  .string()
  .min(8, 'Use at least 8 characters')
  .max(128, 'Use at most 128 characters')
  .meta({ example: 'my-secret-123' });

export const OtpRequestBody = z.object({ phone: PhoneSchema });
export const OtpVerifyBody = z.object({
  phone: PhoneSchema,
  code: z
    .string()
    .regex(/^\d{6}$/, 'Enter the 6-digit code')
    .meta({ example: '482915' }),
  name: Name.optional().meta({
    description: 'Register tab: required for a new number (else REGISTRATION_REQUIRED)',
  }),
});
export const RegisterBody = z.object({ name: Name, email: Email, password: NewPassword });
export const LoginBody = z.object({
  email: Email,
  password: z.string().min(1, 'Enter your password').max(128),
});
export const ForgotPasswordBody = z.object({ email: Email });
export const ResetPasswordBody = z.object({
  token: z.string().min(20).max(200).meta({ description: 'From the reset link (?token=…)' }),
  password: NewPassword,
});

export const OtpSentSchema = z
  .object({
    phone: z.string().meta({ example: '01712345678' }),
    expiresInSeconds: z.number().int().meta({ example: 300 }),
    resendAfterSeconds: z
      .number()
      .int()
      .meta({ description: 'Resend timer (PDF 08)', example: 60 }),
  })
  .meta({ id: 'OtpSent' });

export const CustomerSchema = z
  .object({
    id: z.number().int(),
    name: z.string().meta({ example: 'Rahima Akter' }),
    phone: z.string().nullable().meta({ example: '01712345678' }),
    email: z.string().nullable().meta({ example: 'rahima@example.com' }),
    hasPassword: z.boolean().meta({ description: 'Can sign in with email and password' }),
    createdAt: z.iso.datetime(),
  })
  .meta({ id: 'Customer', description: 'The signed-in customer' });
export type CustomerDto = z.infer<typeof CustomerSchema>;

export const SignedInSchema = z
  .object({
    customer: CustomerSchema,
    isNewCustomer: z.boolean().meta({ description: 'true when this request created the account' }),
  })
  .meta({ id: 'SignedIn', description: 'Login cookies are set on this response' });

export const MessageSchema = z.object({ message: z.string() }).meta({ id: 'Message' });

interface CustomerRow {
  id: number;
  name: string;
  phone: string | null;
  email: string | null;
  passwordHash: string | null;
  createdAt: Date;
}
export const toCustomerDto = (c: CustomerRow): CustomerDto => ({
  id: c.id,
  name: c.name,
  phone: c.phone,
  email: c.email,
  hasPassword: c.passwordHash !== null,
  createdAt: c.createdAt.toISOString(),
});
