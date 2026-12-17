import { type Request, Router } from 'express';
import { ipKeyGenerator } from 'express-rate-limit';

import { config } from '../../config/env.js';
import { limit, MIN } from '../../lib/http/rate-limit.js';
import { paginationMeta, sendOk } from '../../lib/http/response.js';
import { parseRequest } from '../../lib/http/validate.js';
import { normalizePhone } from '../../lib/phone.js';
import { prisma } from '../../lib/prisma.js';
import { customerIdOf, optionalCustomer, requireCustomer } from '../auth/auth.middleware.js';
import { OrderNoParams } from '../payments/payments.schemas.js';
import {
  ChangeStatusBody,
  MyOrdersQuery,
  normalizeOrderNo,
  TrackOrderBody,
} from './orders.schemas.js';
import {
  changeOrderStatus,
  myOrders,
  myOrderStats,
  orderConfirmation,
  orderInvoice,
  reorder,
  trackOrder,
} from './orders.service.js';

/**
 * Orders after checkout: confirmation (P4-BE-01), tracking (P4-BE-02), my orders (P4-BE-03, 04),
 * invoice (P4-BE-05), test tool (P4-BE-06).
 */
export const ordersRouter = Router();

/** GET /orders/:orderNo/confirmation — PDF 06, with X-Order-Token or as the signed-in owner. */
ordersRouter.get('/orders/:orderNo/confirmation', optionalCustomer, async (req, res) => {
  const { params } = parseRequest(req, { params: OrderNoParams });
  const who = { token: req.get('x-order-token'), customerId: req.customerId };
  sendOk(res, await orderConfirmation(prisma, params.orderNo, who));
});

/** GET /orders/:orderNo/invoice — printable HTML, same access as the confirmation. */
ordersRouter.get('/orders/:orderNo/invoice', optionalCustomer, async (req, res) => {
  const { params } = parseRequest(req, { params: OrderNoParams });
  const who = { token: req.get('x-order-token'), customerId: req.customerId };
  const html = await orderInvoice(prisma, params.orderNo, who);
  // Only its own styles and the logo inside it; nothing in the page can run or load.
  res.set(
    'Content-Security-Policy',
    "default-src 'none'; style-src 'unsafe-inline'; img-src data:; base-uri 'none'; form-action 'none'; frame-ancestors 'self'",
  );
  res.type('html').send(html);
});

/**
 * Against guessing: order numbers follow each other, so wrong tries are counted per order number
 * (trying phones) and per phone number (trying orders). Successful look-ups are not counted.
 */
const wrongTries = (field: 'orderNo' | 'phone', normalize: (v: string) => string | null) =>
  limit(
    10,
    15 * MIN,
    (req: Request) => {
      const raw = (req.body as Record<string, unknown> | undefined)?.[field];
      const value = typeof raw === 'string' ? normalize(raw) : null;
      return value ? `${field}:${value}` : `ip:${ipKeyGenerator(req.ip ?? 'unknown')}`;
    },
    { onlyFailed: true },
  );

/** POST /orders/track — PDF 07: order number + phone. */
ordersRouter.post(
  '/orders/track',
  wrongTries('orderNo', normalizeOrderNo),
  wrongTries('phone', normalizePhone),
  async (req, res) => {
    res.set('Cache-Control', 'private, no-store');
    const { body } = parseRequest(req, { body: TrackOrderBody });
    sendOk(res, await trackOrder(prisma, body.orderNo, body.phone));
  },
);

ordersRouter.use('/me/orders', requireCustomer);

/** GET /me/orders?filter=&page=&limit= — the PDF 09 table, newest first. */
ordersRouter.get('/me/orders', async (req, res) => {
  const { query } = parseRequest(req, { query: MyOrdersQuery });
  const { orders, total } = await myOrders(prisma, customerIdOf(req), query);
  sendOk(res, orders, paginationMeta(query.page, query.limit, total));
});

/** GET /me/orders/stats — total orders, ongoing orders, total saved. */
ordersRouter.get('/me/orders/stats', async (req, res) => {
  sendOk(res, await myOrderStats(prisma, customerIdOf(req)));
});

/** GET /me/orders/:orderNo — one of the customer's own orders. */
ordersRouter.get('/me/orders/:orderNo', async (req, res) => {
  const { params } = parseRequest(req, { params: OrderNoParams });
  const who = { token: undefined, customerId: customerIdOf(req) };
  sendOk(res, await orderConfirmation(prisma, params.orderNo, who));
});

/** POST /me/orders/:orderNo/reorder — "Order again": its items into the cart. */
ordersRouter.post('/me/orders/:orderNo/reorder', async (req, res) => {
  const { params } = parseRequest(req, { params: OrderNoParams });
  sendOk(res, await reorder(prisma, req, res, params.orderNo));
});

/** POST /dev/orders/:orderNo/status — test tool, only there with DEV_ORDER_STATUS=true. */
if (config.devOrderStatus) {
  ordersRouter.post('/dev/orders/:orderNo/status', async (req, res) => {
    const { params, body } = parseRequest(req, { params: OrderNoParams, body: ChangeStatusBody });
    sendOk(res, await changeOrderStatus(prisma, params.orderNo, body));
  });
}
