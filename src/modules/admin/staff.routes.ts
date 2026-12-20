import { Router } from 'express';

import { sendCreated, sendOk } from '../../lib/http/response.js';
import { parseRequest } from '../../lib/http/validate.js';
import { logger } from '../../lib/logger.js';
import { prisma } from '../../lib/prisma.js';
import { requirePermission, staffOf } from './admin.middleware.js';
import { CreateStaffBody, StaffIdParams, toStaff, UpdateStaffBody } from './staff.schemas.js';
import { createStaff, listStaff, renewPasswordLink, updateStaff } from './staff.service.js';

/** Settings › Staff & roles (PDF 21). Owner only. Mounted under /admin after requireStaff. */
export const staffRouter = Router();
staffRouter.use('/staff', requirePermission('staff'));

/** GET /admin/staff — everyone, deactivated accounts too. */
staffRouter.get('/staff', async (req, res) => {
  const you = staffOf(req).admin.id;
  sendOk(
    res,
    (await listStaff(prisma)).map((a) => toStaff(a, you)),
  );
});

/** POST /admin/staff — new account and the link to choose its password. */
staffRouter.post('/staff', async (req, res) => {
  const { body } = parseRequest(req, { body: CreateStaffBody });
  const you = staffOf(req).admin.id;
  const { staff, passwordLink } = await createStaff(prisma, body);
  logger.info({ byStaffId: you, staffId: staff.id, role: staff.role }, 'Staff account created');
  sendCreated(res, { staff: toStaff(staff, you), passwordLink });
});

/** PATCH /admin/staff/:id — name, phone, role, active. */
staffRouter.patch('/staff/:id', async (req, res) => {
  const { params, body } = parseRequest(req, { params: StaffIdParams, body: UpdateStaffBody });
  const you = staffOf(req).admin.id;
  const staff = await updateStaff(prisma, params.id, body);
  logger.info(
    { byStaffId: you, staffId: staff.id, role: staff.role, isActive: staff.isActive },
    'Staff account changed',
  );
  sendOk(res, toStaff(staff, you));
});

/** POST /admin/staff/:id/password-link — a new link; the ones before it stop working. */
staffRouter.post('/staff/:id/password-link', async (req, res) => {
  const { params } = parseRequest(req, { params: StaffIdParams });
  const link = await renewPasswordLink(prisma, params.id);
  logger.info(
    { byStaffId: staffOf(req).admin.id, staffId: params.id },
    'Staff password link created',
  );
  sendCreated(res, link);
});
