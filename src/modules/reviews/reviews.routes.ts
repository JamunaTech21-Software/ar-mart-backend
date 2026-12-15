import { type Request, Router } from 'express';

import { limit, MIN } from '../../lib/http/rate-limit.js';
import { sendCreated } from '../../lib/http/response.js';
import { parseRequest } from '../../lib/http/validate.js';
import { prisma } from '../../lib/prisma.js';
import { customerIdOf, requireCustomer } from '../auth/auth.middleware.js';
import { ProductSlugParamsSchema } from '../catalog/product-detail.schemas.js';
import { WriteReviewBody } from './reviews.schemas.js';
import { writeReview } from './reviews.service.js';

/** Writing reviews (P2-BE-09). Reading them is GET /products/:slug/reviews (catalog). */
export const reviewsRouter = Router();

// After requireCustomer, so the key is the customer (an IP is shared by many mobile users).
const perCustomer = limit(10, 60 * MIN, (req: Request) => `customer:${String(req.customerId)}`);

/** POST /products/:slug/reviews — 201 PENDING review; a second one → 409. */
reviewsRouter.post('/products/:slug/reviews', requireCustomer, perCustomer, async (req, res) => {
  const { params, body } = parseRequest(req, {
    params: ProductSlugParamsSchema,
    body: WriteReviewBody,
  });
  sendCreated(res, await writeReview(prisma, customerIdOf(req), params.slug, body));
});
