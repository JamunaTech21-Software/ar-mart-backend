import { Router } from 'express';

import { limit, MIN } from '../../lib/http/rate-limit.js';
import { sendOk } from '../../lib/http/response.js';
import { parseRequest } from '../../lib/http/validate.js';
import { prisma } from '../../lib/prisma.js';
import { optionalCustomer } from '../auth/auth.middleware.js';
import {
  productSummarySelect,
  type ProductSummary,
  toProductSummary,
} from '../catalog/product-summary.js';
import { AddItemBody, CouponBody, ItemIdParams, UpdateItemBody } from './cart.schemas.js';
import {
  addItem,
  applyCoupon,
  cartView,
  clearCart,
  findCart,
  removeCoupon,
  removeItem,
  suggestionIds,
  updateItem,
} from './cart.service.js';

/** The cart (P3-BE-02): guests (am_cart cookie) and signed-in customers alike. Never cached. */
export const cartRouter = Router();
cartRouter.use('/cart', optionalCustomer);

/** GET /cart — the cart with current prices (header badge, drawer, cart page). */
cartRouter.get('/cart', async (req, res) => {
  sendOk(res, await cartView(prisma, await findCart(prisma, req)));
});

/** POST /cart/items — add a variant (adds to the line if it is already there). */
cartRouter.post('/cart/items', async (req, res) => {
  const { body } = parseRequest(req, { body: AddItemBody });
  sendOk(res, await addItem(prisma, req, res, body.variantId, body.quantity));
});

/** PATCH /cart/items/:id — set a line's quantity. */
cartRouter.patch('/cart/items/:id', async (req, res) => {
  const { params, body } = parseRequest(req, { params: ItemIdParams, body: UpdateItemBody });
  sendOk(res, await updateItem(prisma, req, params.id, body.quantity));
});

/** DELETE /cart/items/:id — remove a line (safe to repeat). */
cartRouter.delete('/cart/items/:id', async (req, res) => {
  const { params } = parseRequest(req, { params: ItemIdParams });
  sendOk(res, await removeItem(prisma, req, params.id));
});

/** DELETE /cart — remove everything ("Clear all", PDF 04). */
cartRouter.delete('/cart', async (req, res) => {
  sendOk(res, await clearCart(prisma, req));
});

/** POST /cart/coupon — apply a code (replaces an applied one). 20 tries per 15 minutes. */
cartRouter.post('/cart/coupon', limit(20, 15 * MIN), async (req, res) => {
  const { body } = parseRequest(req, { body: CouponBody });
  sendOk(res, await applyCoupon(prisma, req, body.code));
});

/** DELETE /cart/coupon — take the coupon off. */
cartRouter.delete('/cart/coupon', async (req, res) => {
  sendOk(res, await removeCoupon(prisma, req));
});

/** GET /cart/suggestions — "You may also like" (PDF 04): 8 product cards. */
cartRouter.get('/cart/suggestions', async (req, res) => {
  const ids = await suggestionIds(prisma, req, 8);
  const rows = await prisma.product.findMany({
    where: { id: { in: ids } },
    select: productSummarySelect(new Date()),
  });
  const byId = new Map(rows.map((r) => [r.id, r]));
  sendOk(
    res,
    ids.flatMap((id): ProductSummary[] => {
      const row = byId.get(id);
      const card = row ? toProductSummary(row) : null;
      return card ? [card] : [];
    }),
  );
});
