import { Router } from 'express';

import { sendCreated, sendOk } from '../../lib/http/response.js';
import { parseRequest } from '../../lib/http/validate.js';
import { prisma } from '../../lib/prisma.js';
import { requirePermission, staffOf } from '../admin/admin.middleware.js';
import { LookupQuery, ManualOrderBody, ManualQuoteBody } from './manual-orders.schemas.js';
import { createManualOrder, lookupCustomer, quoteManualOrder } from './manual-orders.service.js';

/** "Manual order" (PDF 13). Mounted under /admin after requireStaff. */
export const manualOrdersRouter = Router();
const mayOrder = requirePermission('orders');

/** GET /admin/customers/lookup?phone= — name and last address for a phone number. */
manualOrdersRouter.get('/customers/lookup', mayOrder, async (req, res) => {
  const { query } = parseRequest(req, { query: LookupQuery });
  sendOk(res, await lookupCustomer(prisma, query.phone));
});

/** POST /admin/orders/quote — prices, stock, zone and coupon; saves nothing. */
manualOrdersRouter.post('/orders/quote', mayOrder, async (req, res) => {
  const { body } = parseRequest(req, { body: ManualQuoteBody });
  sendOk(res, await quoteManualOrder(prisma, body));
});

/** POST /admin/orders — 201; 200 when the same checkoutId was already saved. */
manualOrdersRouter.post('/orders', mayOrder, async (req, res) => {
  const { body } = parseRequest(req, { body: ManualOrderBody });
  const { created, ...data } = await createManualOrder(prisma, staffOf(req).admin.id, body);
  if (created) sendCreated(res, data);
  else sendOk(res, data);
});
