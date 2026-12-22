import { Router } from 'express';

import { dhakaDate } from '../../lib/dhaka-time.js';
import { limit, MIN } from '../../lib/http/rate-limit.js';
import { paginationMeta, sendOk } from '../../lib/http/response.js';
import { parseRequest } from '../../lib/http/validate.js';
import { logger } from '../../lib/logger.js';
import { prisma } from '../../lib/prisma.js';
import { requirePermission, staffOf } from '../admin/admin.middleware.js';
import {
  BlockCustomerBody,
  CustomerExportQuery,
  CustomerPhoneParams,
  CustomerSmsBody,
  CustomersQuery,
} from './customers.schemas.js';
import {
  customerPage,
  exportCustomers,
  listCustomers,
  sendCustomerSms,
  setBlocked,
} from './customers.service.js';

/** Customers (PDF 18). Mounted under /admin after requireStaff, after the manual order lookup. */
export const customersRouter = Router();
customersRouter.use('/customers', requirePermission('customers'));

/** GET /admin/customers — the list with the four cards. */
customersRouter.get('/customers', async (req, res) => {
  const { query } = parseRequest(req, { query: CustomersQuery });
  const { rows, total, kpis } = await listCustomers(prisma, query);
  sendOk(res, rows, { ...paginationMeta(query.page, query.limit, total), kpis });
});

/** GET /admin/customers/export — the filtered list as CSV. */
customersRouter.get('/customers/export', async (req, res) => {
  const { query } = parseRequest(req, { query: CustomerExportQuery });
  const csv = await exportCustomers(prisma, query);
  // The file holds names and phone numbers: keep a record of who took it.
  logger.info({ byStaffId: staffOf(req).admin.id }, 'Customers exported');
  res
    .type('text/csv; charset=utf-8')
    .set(
      'Content-Disposition',
      `attachment; filename="ar-mart-customers-${dhakaDate(new Date())}.csv"`,
    )
    .send(csv);
});

/** POST /admin/customers/sms — one text to the ticked customers or a whole filter. */
customersRouter.post(
  '/customers/sms',
  limit(20, 60 * MIN, (req) => `customer-sms|${String(staffOf(req).admin.id)}`),
  async (req, res) => {
    const { body } = parseRequest(req, { body: CustomerSmsBody });
    sendOk(res, await sendCustomerSms(prisma, staffOf(req).admin.id, body));
  },
);

/** GET /admin/customers/:phone — the customer page. */
customersRouter.get('/customers/:phone', async (req, res) => {
  const { params } = parseRequest(req, { params: CustomerPhoneParams });
  sendOk(res, await customerPage(prisma, params.phone));
});

/** PATCH /admin/customers/:phone — block or unblock the account. */
customersRouter.patch('/customers/:phone', async (req, res) => {
  const { params, body } = parseRequest(req, {
    params: CustomerPhoneParams,
    body: BlockCustomerBody,
  });
  sendOk(res, await setBlocked(prisma, staffOf(req).admin.id, params.phone, body.blocked));
});
