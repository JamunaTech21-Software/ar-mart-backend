import { Router } from 'express';

import { dhakaDate } from '../../lib/dhaka-time.js';
import { sendOk } from '../../lib/http/response.js';
import { parseRequest } from '../../lib/http/validate.js';
import { prisma } from '../../lib/prisma.js';
import { requirePermission } from '../admin/admin.middleware.js';
import { SalesQuery } from './dashboard.schemas.js';
import { dashboard, salesByDay, salesCsv } from './dashboard.service.js';

/** Admin dashboard (PDF 12). Mounted under /admin after requireStaff. */
export const dashboardRouter = Router();
dashboardRouter.use('/dashboard', requirePermission('dashboard'));

dashboardRouter.get('/dashboard', async (_req, res) => {
  sendOk(res, await dashboard(prisma));
});

dashboardRouter.get('/dashboard/sales', async (req, res) => {
  const { query } = parseRequest(req, { query: SalesQuery });
  sendOk(res, await salesByDay(prisma, query.days));
});

dashboardRouter.get('/dashboard/sales/export', async (req, res) => {
  const { query } = parseRequest(req, { query: SalesQuery });
  res
    .type('text/csv; charset=utf-8')
    .set(
      'Content-Disposition',
      `attachment; filename="ar-mart-sales-${String(query.days)}-days-${dhakaDate(new Date())}.csv"`,
    )
    .send(await salesCsv(prisma, query.days));
});
