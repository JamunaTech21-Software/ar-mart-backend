import { type Request, Router } from 'express';
import { ipKeyGenerator } from 'express-rate-limit';

import { limit, MIN } from '../../lib/http/rate-limit.js';
import { sendCreated, sendOk } from '../../lib/http/response.js';
import { parseRequest } from '../../lib/http/validate.js';
import { normalizePhone } from '../../lib/phone.js';
import { prisma } from '../../lib/prisma.js';
import { optionalCustomer } from '../auth/auth.middleware.js';
import { OrderNoParams, PayOrderBody } from '../payments/payments.schemas.js';
import { CheckoutBody, QuoteQuerySchema } from './checkout.schemas.js';
import { checkoutOptions, checkoutQuote, payOrder, placeOrder } from './checkout.service.js';

/** Checkout (P3-BE-05, 06, 08): guests and customers. */
export const checkoutRouter = Router();
checkoutRouter.use('/checkout', optionalCustomer);

/**
 * Against fake COD orders: 10 orders per IP and 5 per phone number an hour. Only placed orders
 * count, so fixing a rejected form (wrong total, missing field) never uses them up.
 */
const perIp = limit(10, 60 * MIN, undefined, { onlySuccessful: true });
const phoneKey = (req: Request) => {
  const phone = (req.body as { phone?: unknown } | undefined)?.phone;
  const normal = typeof phone === 'string' ? normalizePhone(phone) : null;
  return normal ? `phone:${normal}` : `ip:${ipKeyGenerator(req.ip ?? 'unknown')}`;
};
const perPhone = limit(5, 60 * MIN, phoneKey, { onlySuccessful: true });

/** GET /checkout/options — zone cards, payment methods, free-delivery and minimum-order amounts. */
checkoutRouter.get('/checkout/options', async (_req, res) => {
  sendOk(res, await checkoutOptions(prisma));
});

/** GET /checkout/quote?thanaId= — the PDF 05 order box for the chosen thana. */
checkoutRouter.get('/checkout/quote', async (req, res) => {
  const { query } = parseRequest(req, { query: QuoteQuerySchema });
  sendOk(res, await checkoutQuote(prisma, req, query.thanaId));
});

/** POST /checkout — place the order (201; 200 when the same checkoutId was already placed). */
checkoutRouter.post('/checkout', perIp, perPhone, async (req, res) => {
  const { body } = parseRequest(req, { body: CheckoutBody });
  const placed = await placeOrder(prisma, req, body);
  const { created, ...data } = placed;
  if (created) sendCreated(res, data);
  else sendOk(res, data);
});

/** POST /orders/:orderNo/payment — card orders: pay again, or check that the payment arrived. */
checkoutRouter.post('/orders/:orderNo/payment', limit(60, 15 * MIN), async (req, res) => {
  const { params, body } = parseRequest(req, { params: OrderNoParams, body: PayOrderBody });
  res.set('Cache-Control', 'private, no-store');
  sendOk(res, await payOrder(prisma, params.orderNo, body.confirmationToken));
});
