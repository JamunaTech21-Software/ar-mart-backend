import { type Request, Router } from 'express';
import { ipKeyGenerator } from 'express-rate-limit';

import { config } from '../../config/env.js';
import { limit, MIN } from '../../lib/http/rate-limit.js';
import { sendOk } from '../../lib/http/response.js';
import { parseRequest } from '../../lib/http/validate.js';
import { normalizePhone } from '../../lib/phone.js';
import { prisma } from '../../lib/prisma.js';
import { optionalCustomer } from '../auth/auth.middleware.js';
import { OrderNoParams } from '../payments/payments.schemas.js';
import { ChangeStatusBody, normalizeOrderNo, TrackOrderBody } from './orders.schemas.js';
import { changeOrderStatus, orderConfirmation, trackOrder } from './orders.service.js';

/** Orders after checkout: confirmation (P4-BE-01), tracking (P4-BE-02), test tool (P4-BE-06). */
export const ordersRouter = Router();

/** GET /orders/:orderNo/confirmation — PDF 06, with X-Order-Token or as the signed-in owner. */
ordersRouter.get('/orders/:orderNo/confirmation', optionalCustomer, async (req, res) => {
  const { params } = parseRequest(req, { params: OrderNoParams });
  const who = { token: req.get('x-order-token'), customerId: req.customerId };
  sendOk(res, await orderConfirmation(prisma, params.orderNo, who));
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

/** POST /dev/orders/:orderNo/status — test tool, only there with DEV_ORDER_STATUS=true. */
if (config.devOrderStatus) {
  ordersRouter.post('/dev/orders/:orderNo/status', async (req, res) => {
    const { params, body } = parseRequest(req, { params: OrderNoParams, body: ChangeStatusBody });
    sendOk(res, await changeOrderStatus(prisma, params.orderNo, body));
  });
}
