import { type Request, Router } from 'express';
import { ipKeyGenerator } from 'express-rate-limit';

import { limit, MIN } from '../../lib/http/rate-limit.js';
import { sendCreated, sendNoContent, sendOk } from '../../lib/http/response.js';
import { parseRequest } from '../../lib/http/validate.js';
import { prisma } from '../../lib/prisma.js';
import { mergeGuestCart } from '../cart/cart.service.js';
import {
  ForgotPasswordBody,
  LoginBody,
  OtpRequestBody,
  OtpVerifyBody,
  RegisterBody,
  ResetPasswordBody,
  toCustomerDto,
} from './auth.schemas.js';
import { requestOtp, verifyOtp } from './otp.service.js';
import {
  loginWithEmail,
  registerWithEmail,
  requestPasswordReset,
  resetPassword,
} from './password.service.js';
import { clientMeta, endSession, rotateSession, startSession } from './session.service.js';

export const authRouter = Router();

const ipKey = (req: Request) => ipKeyGenerator(req.ip ?? 'unknown');
const emailKey = (req: Request) => {
  const body = req.body as { email?: unknown } | undefined;
  const email = typeof body?.email === 'string' ? body.email.trim().toLowerCase() : '';
  return `${ipKey(req)}|${email}`;
};

/** POST /auth/otp/request — send a 6-digit code to the phone (PDF 08). */
authRouter.post('/auth/otp/request', limit(10, 15 * MIN), async (req, res) => {
  const { body } = parseRequest(req, { body: OtpRequestBody });
  sendOk(res, await requestOtp(prisma, body.phone, req.ip));
});

/** POST /auth/otp/verify — check the code; signs in (or registers with `name`). */
authRouter.post('/auth/otp/verify', limit(20, 15 * MIN), async (req, res) => {
  const { body } = parseRequest(req, { body: OtpVerifyBody });
  const { customer, isNewCustomer } = await verifyOtp(prisma, body);
  await startSession(prisma, res, customer.id, clientMeta(req));
  await mergeGuestCart(prisma, req, res, customer.id);
  sendOk(res, { customer: toCustomerDto(customer), isNewCustomer });
});

/** POST /auth/register — email and password account; signs in. */
authRouter.post('/auth/register', limit(10, 60 * MIN), async (req, res) => {
  const { body } = parseRequest(req, { body: RegisterBody });
  const customer = await registerWithEmail(prisma, body);
  await startSession(prisma, res, customer.id, clientMeta(req));
  await mergeGuestCart(prisma, req, res, customer.id);
  sendCreated(res, { customer: toCustomerDto(customer), isNewCustomer: true });
});

/** POST /auth/login — email and password. */
authRouter.post('/auth/login', limit(10, 15 * MIN, emailKey), async (req, res) => {
  const { body } = parseRequest(req, { body: LoginBody });
  const customer = await loginWithEmail(prisma, body);
  await startSession(prisma, res, customer.id, clientMeta(req));
  await mergeGuestCart(prisma, req, res, customer.id);
  sendOk(res, { customer: toCustomerDto(customer), isNewCustomer: false });
});

/** POST /auth/password/forgot — always the same answer; a link goes to existing accounts. */
authRouter.post('/auth/password/forgot', limit(5, 15 * MIN), async (req, res) => {
  const { body } = parseRequest(req, { body: ForgotPasswordBody });
  await requestPasswordReset(prisma, body.email);
  sendOk(res, { message: 'If an account uses this email, a reset link has been sent' });
});

/** POST /auth/password/reset — new password from the link; signs out everywhere. */
authRouter.post('/auth/password/reset', limit(10, 15 * MIN, ipKey), async (req, res) => {
  const { body } = parseRequest(req, { body: ResetPasswordBody });
  await resetPassword(prisma, body);
  sendOk(res, { message: 'Your password has been changed. Please sign in' });
});

/** POST /auth/refresh — new access token (and refresh token) from the refresh cookie. */
authRouter.post('/auth/refresh', async (req, res) => {
  const customerId = await rotateSession(prisma, req, res);
  const customer = await prisma.customer.findUniqueOrThrow({ where: { id: customerId } });
  sendOk(res, { customer: toCustomerDto(customer), isNewCustomer: false });
});

/** POST /auth/logout — ends this login and clears the cookies. */
authRouter.post('/auth/logout', async (req, res) => {
  await endSession(prisma, req, res);
  sendNoContent(res);
});
