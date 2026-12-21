import { Router } from 'express';

import { dhakaDate } from '../../lib/dhaka-time.js';
import { paginationMeta, sendCreated, sendOk } from '../../lib/http/response.js';
import { parseRequest } from '../../lib/http/validate.js';
import { logger } from '../../lib/logger.js';
import { prisma } from '../../lib/prisma.js';
import { requirePermission, staffOf } from '../admin/admin.middleware.js';
import { OrderNoParams } from '../payments/payments.schemas.js';
import { AddNoteBody, LogCallBody, RefundBody } from './admin-order-page.schemas.js';
import { addNote, logCall, orderPage, refundOrder } from './admin-order-page.service.js';
import { exportOrders, invoicesFor } from './admin-orders-files.service.js';
import {
  AdminOrdersQuery,
  AdminStatusBody,
  BulkOrdersBody,
  InvoicesQuery,
  OrderExportQuery,
} from './admin-orders.schemas.js';
import { bulkOrders, listOrders, setOrderStatus } from './admin-orders.service.js';
import { sendInvoiceHtml } from './invoice.js';

/** Orders page (PDF 13) and order page (PDF 14). Mounted under /admin after requireStaff. */
export const adminOrdersRouter = Router();
adminOrdersRouter.use('/orders', requirePermission('orders'));

/** GET /admin/orders — tabs, filters, pages and the four cards. */
adminOrdersRouter.get('/orders', async (req, res) => {
  const { query } = parseRequest(req, { query: AdminOrdersQuery });
  const { rows, total, ...more } = await listOrders(prisma, query);
  sendOk(res, rows, { ...paginationMeta(query.page, query.limit, total), ...more });
});

/** GET /admin/orders/export — the filtered list as CSV. */
adminOrdersRouter.get('/orders/export', async (req, res) => {
  const { query } = parseRequest(req, { query: OrderExportQuery });
  const csv = await exportOrders(prisma, query);
  // The file holds customers' names, phones and addresses: keep a record of who took it.
  logger.info({ byStaffId: staffOf(req).admin.id }, 'Orders exported');
  res
    .type('text/csv; charset=utf-8')
    .set(
      'Content-Disposition',
      `attachment; filename="ar-mart-orders-${dhakaDate(new Date())}.csv"`,
    )
    .send(csv);
});

/** GET /admin/orders/invoices?orderNos= — one printable page. */
adminOrdersRouter.get('/orders/invoices', async (req, res) => {
  const { query } = parseRequest(req, { query: InvoicesQuery });
  sendInvoiceHtml(res, await invoicesFor(prisma, query.orderNos));
});

/** POST /admin/orders/bulk — confirm or cancel the ticked orders. */
adminOrdersRouter.post('/orders/bulk', async (req, res) => {
  const { body } = parseRequest(req, { body: BulkOrdersBody });
  sendOk(res, await bulkOrders(prisma, staffOf(req).admin.id, body));
});

/** PATCH /admin/orders/:orderNo/status — the next status, with or without SMS. */
adminOrdersRouter.patch('/orders/:orderNo/status', async (req, res) => {
  const { params, body } = parseRequest(req, { params: OrderNoParams, body: AdminStatusBody });
  sendOk(res, await setOrderStatus(prisma, staffOf(req).admin.id, params.orderNo, body));
});

/** GET /admin/orders/:orderNo — everything on the order page. */
adminOrdersRouter.get('/orders/:orderNo', async (req, res) => {
  const { params } = parseRequest(req, { params: OrderNoParams });
  sendOk(res, await orderPage(prisma, params.orderNo));
});

/** POST /admin/orders/:orderNo/notes — an internal note. */
adminOrdersRouter.post('/orders/:orderNo/notes', async (req, res) => {
  const { params, body } = parseRequest(req, { params: OrderNoParams, body: AddNoteBody });
  sendCreated(res, await addNote(prisma, staffOf(req).admin.id, params.orderNo, body));
});

/** POST /admin/orders/:orderNo/calls — a phone confirmation attempt. */
adminOrdersRouter.post('/orders/:orderNo/calls', async (req, res) => {
  const { params, body } = parseRequest(req, { params: OrderNoParams, body: LogCallBody });
  sendCreated(res, await logCall(prisma, staffOf(req).admin.id, params.orderNo, body));
});

/** POST /admin/orders/:orderNo/refund — the money back, by card or recorded by hand. */
adminOrdersRouter.post('/orders/:orderNo/refund', async (req, res) => {
  const { params, body } = parseRequest(req, { params: OrderNoParams, body: RefundBody });
  sendOk(res, await refundOrder(prisma, staffOf(req).admin.id, params.orderNo, body));
});
