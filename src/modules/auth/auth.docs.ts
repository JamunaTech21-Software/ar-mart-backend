import type { z } from 'zod';

import { errorResponses, registry, successResponse } from '../../docs/registry.js';
import {
  ForgotPasswordBody,
  LoginBody,
  MessageSchema,
  OtpRequestBody,
  OtpSentSchema,
  OtpVerifyBody,
  RegisterBody,
  ResetPasswordBody,
  SignedInSchema,
} from './auth.schemas.js';

const COOKIES =
  'On success the response sets two HttpOnly cookies: `am_access` (15 min, every request) and `am_refresh` ' +
  '(30 days, only sent to /api/v1/auth). Call the API through the storefront’s own domain (Next.js rewrite of ' +
  '`/api/v1/*`) so they are first-party cookies.';

const json = (schema: z.ZodType) => ({ content: { 'application/json': { schema } } });
const post = (
  path: string,
  summary: string,
  description: string,
  body: z.ZodType | null,
  ok: { status: 200 | 201 | 204; schema?: z.ZodType; description: string },
  errors: number[],
) => {
  registry.registerPath({
    method: 'post',
    path: `/api/v1${path}`,
    tags: ['Auth'],
    summary,
    description,
    ...(body ? { request: { body: json(body) } } : {}),
    responses: {
      [ok.status]: ok.schema
        ? { description: ok.description, ...json(successResponse(ok.schema)) }
        : { description: ok.description },
      ...errorResponses(...errors),
    },
  });
};

post(
  '/auth/otp/request',
  'Send a sign-in code (SMS)',
  'Sends a 6-digit code to a Bangladeshi mobile number (PDF 08). Valid 5 minutes; only the newest code works. ' +
    'Start the resend timer with `resendAfterSeconds`. Asking again sooner, or more than 5 times an hour, → 429 with ' +
    '`details.retryAfterSeconds`. The answer is the same whether or not the number has an account.',
  OtpRequestBody,
  { status: 200, schema: OtpSentSchema, description: 'Code sent' },
  [400, 429],
);

post(
  '/auth/otp/verify',
  'Sign in or register with the code',
  'Existing customer → signed in. New number: send `name` (Register tab) to create the account; without it → ' +
    '409 `REGISTRATION_REQUIRED` and the same code can be sent again with the name. Wrong code → 400 `OTP_INVALID` ' +
    '(`details.attemptsLeft`); expired or 5 wrong tries → 400 `OTP_EXPIRED` (ask for a new code). ' +
    COOKIES,
  OtpVerifyBody,
  { status: 200, schema: SignedInSchema, description: 'Signed in' },
  [400, 403, 409, 429],
);

post(
  '/auth/register',
  'Register with email and password',
  'Creates an account and signs in. Email already used → 409 CONFLICT. ' + COOKIES,
  RegisterBody,
  { status: 201, schema: SignedInSchema, description: 'Registered and signed in' },
  [400, 409, 429],
);

post(
  '/auth/login',
  'Sign in with email and password',
  'Wrong email or password → 401 `INVALID_CREDENTIALS` (same message for both). 10 tries per 15 minutes per email. ' +
    COOKIES,
  LoginBody,
  { status: 200, schema: SignedInSchema, description: 'Signed in' },
  [400, 401, 403, 429],
);

post(
  '/auth/password/forgot',
  'Forgot password',
  'Sends a reset link (1 hour, single use) to {storefront}/account/reset-password?token=… if an account uses the email. ' +
    'Always the same answer. Until an email provider is chosen the link is written to the server log.',
  ForgotPasswordBody,
  { status: 200, schema: MessageSchema, description: 'Request accepted' },
  [400, 429],
);

post(
  '/auth/password/reset',
  'Choose a new password',
  'Uses the token from the link. Invalid, used or expired → 400 `TOKEN_INVALID`. Signs the customer out on every device; ' +
    'they then sign in with the new password.',
  ResetPasswordBody,
  { status: 200, schema: MessageSchema, description: 'Password changed' },
  [400, 429],
);

post(
  '/auth/refresh',
  'Refresh the session',
  'Call once when any request returns 401, then retry it. Uses the `am_refresh` cookie, sets new cookies and returns ' +
    'the customer. No or ended session → 401 (cookies cleared): show the signed-out state.',
  null,
  { status: 200, schema: SignedInSchema, description: 'Session refreshed' },
  [401, 403, 429],
);

post(
  '/auth/logout',
  'Sign out',
  'Ends this login and clears both cookies. Always 204.',
  null,
  { status: 204, description: 'Signed out' },
  [429],
);
