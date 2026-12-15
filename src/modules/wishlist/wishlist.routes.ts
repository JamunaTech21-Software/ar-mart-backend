import { Router } from 'express';

import { paginationMeta, sendOk } from '../../lib/http/response.js';
import { parseRequest } from '../../lib/http/validate.js';
import { prisma } from '../../lib/prisma.js';
import { customerIdOf, requireCustomer } from '../auth/auth.middleware.js';
import { WishlistProductParams, WishlistQuerySchema } from './wishlist.schemas.js';
import {
  addToWishlist,
  removeFromWishlist,
  wishlistPage,
  wishlistProductIds,
} from './wishlist.service.js';

/** The signed-in customer's wishlist (P2-BE-08). Product responses stay the same for everyone. */
export const wishlistRouter = Router();
wishlistRouter.use('/me/wishlist', requireCustomer);

/** GET /me/wishlist — product cards for /account/wishlist, newest first, paged. */
wishlistRouter.get('/me/wishlist', async (req, res) => {
  const { query } = parseRequest(req, { query: WishlistQuerySchema });
  const { cards, total } = await wishlistPage(prisma, customerIdOf(req), query.page, query.limit);
  sendOk(res, cards, paginationMeta(query.page, query.limit, total));
});

/** GET /me/wishlist/ids — every wishlisted product id: heart icons and the header count. */
wishlistRouter.get('/me/wishlist/ids', async (req, res) => {
  const productIds = await wishlistProductIds(prisma, customerIdOf(req));
  sendOk(res, { productIds, count: productIds.length });
});

/** PUT /me/wishlist/:productId — add (safe to repeat). */
wishlistRouter.put('/me/wishlist/:productId', async (req, res) => {
  const { params } = parseRequest(req, { params: WishlistProductParams });
  sendOk(res, await addToWishlist(prisma, customerIdOf(req), params.productId));
});

/** DELETE /me/wishlist/:productId — remove (safe to repeat). */
wishlistRouter.delete('/me/wishlist/:productId', async (req, res) => {
  const { params } = parseRequest(req, { params: WishlistProductParams });
  sendOk(res, await removeFromWishlist(prisma, customerIdOf(req), params.productId));
});
