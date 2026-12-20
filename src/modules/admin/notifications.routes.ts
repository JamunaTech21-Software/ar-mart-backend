import { Router } from 'express';

import { paginationMeta, sendOk } from '../../lib/http/response.js';
import { parseRequest } from '../../lib/http/validate.js';
import { prisma } from '../../lib/prisma.js';
import { staffOf } from './admin.middleware.js';
import { notificationsRepository as repo } from './notifications.repository.js';
import {
  NotificationsQuery,
  ReadNotificationsBody,
  toNotification,
} from './notifications.schemas.js';

/** Bell and sidebar badge (PDF 12). Mounted under /admin after requireStaff. */
export const notificationsRouter = Router();

const counts = async (staff: ReturnType<typeof staffOf>['admin']) => {
  const [pendingOrders, unreadNotifications] = await Promise.all([
    repo.pendingOrders(prisma),
    repo.unreadCount(prisma, staff),
  ]);
  return { pendingOrders, unreadNotifications };
};

/** GET /admin/counts — asked once a minute by every open admin page, so it stays small. */
notificationsRouter.get('/counts', async (req, res) => {
  sendOk(res, await counts(staffOf(req).admin));
});

/** GET /admin/notifications — newest first. */
notificationsRouter.get('/notifications', async (req, res) => {
  const { query } = parseRequest(req, { query: NotificationsQuery });
  const { total, rows } = await repo.page(prisma, staffOf(req).admin, query.page, query.limit);
  sendOk(res, rows.map(toNotification), paginationMeta(query.page, query.limit, total));
});

/** POST /admin/notifications/read — some or all; answers with the new counts. */
notificationsRouter.post('/notifications/read', async (req, res) => {
  const { body } = parseRequest(req, { body: ReadNotificationsBody });
  const staff = staffOf(req).admin;
  await repo.markRead(prisma, staff, body.ids ?? null);
  sendOk(res, await counts(staff));
});
