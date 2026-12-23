import { type Request, Router } from 'express';
import { ipKeyGenerator } from 'express-rate-limit';

import { limit, MIN } from '../../lib/http/rate-limit.js';
import { sendNoContent, sendOk } from '../../lib/http/response.js';
import { parseRequest } from '../../lib/http/validate.js';
import { prisma } from '../../lib/prisma.js';
import { adminProductsCsvRouter } from '../catalog/admin-products-csv.routes.js';
import { adminProductsRouter } from '../catalog/admin-products.routes.js';
import { adminCategoriesRouter } from '../catalog/admin-categories.routes.js';
import { consignmentsRouter } from '../orders/consignments.routes.js';
import { manualOrdersRouter } from '../orders/manual-orders.routes.js';
import { customersRouter } from '../customers/customers.routes.js';
import { offersRouter } from '../offers/offers.routes.js';
import { adminContentRouter } from '../content/admin-content.routes.js';
import { dashboardRouter } from '../dashboard/dashboard.routes.js';
import { settingsRouter } from '../settings/settings.routes.js';
import { adminOrdersRouter } from '../orders/admin-orders.routes.js';
import {
  AdminChangePasswordBody,
  AdminForgotPasswordBody,
  AdminLoginBody,
  AdminResendBody,
  AdminSetPasswordBody,
  AdminVerifyBody,
  toAdminMe,
} from './admin-auth.schemas.js';
import { finishAdminLogin, resendAdminCode, startAdminLogin } from './admin-login.service.js';
import {
  changeAdminPassword,
  forgotAdminPassword,
  setAdminPassword,
} from './admin-password.service.js';
import {
  endAdminSession,
  refreshAdminSession,
  startAdminSession,
} from './admin-session.service.js';
import { noStore, requireStaff, staffOf } from './admin.middleware.js';
import { notificationsRouter } from './notifications.routes.js';
import { searchRouter } from './search.routes.js';
import { staffRouter } from './staff.routes.js';

/** Everything under /api/v1/admin. */
export const adminRouter = Router();

const ipKey = (req: Request) => ipKeyGenerator(req.ip ?? 'unknown');
const emailKey = (req: Request) => {
  const body = req.body as { email?: unknown } | undefined;
  const email = typeof body?.email === 'string' ? body.email.trim().toLowerCase() : '';
  return `${ipKey(req)}|${email}`;
};
const failed = { onlyFailed: true };

// ---- Sign-in: the only admin routes that work without a login ----
const authRouter = Router();

/** POST /admin/auth/login — email and password; signs in, or sends the SMS code when that is on (PDF 11). */
authRouter.post(
  '/login',
  limit(50, 15 * MIN, ipKey, failed),
  limit(10, 15 * MIN, emailKey, failed),
  async (req, res) => {
    const { body } = parseRequest(req, { body: AdminLoginBody });
    const { admin, challenge } = await startAdminLogin(prisma, body);
    if (challenge) {
      sendOk(res, { signedIn: false, ...challenge });
      return;
    }
    await startAdminSession(prisma, req, res, admin.id, body.remember);
    sendOk(res, { signedIn: true, admin: toAdminMe(admin) });
  },
);

/** POST /admin/auth/verify — step 2 when the SMS code is on; signs in. */
authRouter.post('/verify', limit(30, 15 * MIN, ipKey, failed), async (req, res) => {
  const { body } = parseRequest(req, { body: AdminVerifyBody });
  const { admin, remember } = await finishAdminLogin(prisma, body);
  await startAdminSession(prisma, req, res, admin.id, remember);
  sendOk(res, toAdminMe(admin));
});

/** POST /admin/auth/resend — a new code for the same sign-in. */
authRouter.post('/resend', limit(20, 15 * MIN, ipKey), async (req, res) => {
  const { body } = parseRequest(req, { body: AdminResendBody });
  sendOk(res, await resendAdminCode(prisma, body.challengeId));
});

/** POST /admin/auth/refresh — new access token from the refresh cookie. */
authRouter.post('/refresh', async (req, res) => {
  sendOk(res, toAdminMe(await refreshAdminSession(prisma, req, res)));
});

/** POST /admin/auth/logout — ends this session and clears the cookies. */
authRouter.post('/logout', async (req, res) => {
  await endAdminSession(prisma, req, res);
  sendNoContent(res);
});

/** POST /admin/auth/forgot-password — always the same answer. */
authRouter.post('/forgot-password', limit(5, 15 * MIN, emailKey), async (req, res) => {
  const { body } = parseRequest(req, { body: AdminForgotPasswordBody });
  await forgotAdminPassword(prisma, body.email);
  sendOk(res, { message: 'If a staff account uses this email, a link has been sent' });
});

/** POST /admin/auth/set-password — new password from the link; signs out everywhere. */
authRouter.post('/set-password', limit(10, 15 * MIN, ipKey), async (req, res) => {
  const { body } = parseRequest(req, { body: AdminSetPasswordBody });
  await setAdminPassword(prisma, body);
  sendOk(res, { message: 'Your password has been set. Please sign in' });
});

adminRouter.use('/admin/auth', noStore, authRouter);

// ---- Everything below needs a signed-in staff member. Add new admin routers after this line. ----
adminRouter.use('/admin', requireStaff);

/** GET /admin/me — who is signed in and what they may use. */
adminRouter.get('/admin/me', (req, res) => {
  sendOk(res, toAdminMe(staffOf(req).admin));
});

/** POST /admin/me/password — change the own password; other devices are signed out. */
adminRouter.post(
  '/admin/me/password',
  limit(10, 15 * MIN, (req) => `staff|${String(staffOf(req).admin.id)}`, failed),
  async (req, res) => {
    const { body } = parseRequest(req, { body: AdminChangePasswordBody });
    const { admin, sessionId } = staffOf(req);
    await changeAdminPassword(prisma, admin, sessionId, body);
    sendOk(res, { message: 'Your password has been changed' });
  },
);

adminRouter.use('/admin', notificationsRouter);
adminRouter.use('/admin', searchRouter);
adminRouter.use('/admin', staffRouter);
adminRouter.use('/admin', adminCategoriesRouter);
adminRouter.use('/admin', adminProductsCsvRouter); // before /products/:id
adminRouter.use('/admin', adminProductsRouter);
adminRouter.use('/admin', adminOrdersRouter);
adminRouter.use('/admin', consignmentsRouter);
adminRouter.use('/admin', manualOrdersRouter); // before customersRouter: /customers/lookup
adminRouter.use('/admin', customersRouter);
adminRouter.use('/admin', offersRouter);
adminRouter.use('/admin', adminContentRouter);
adminRouter.use('/admin', dashboardRouter);
adminRouter.use('/admin', settingsRouter);
