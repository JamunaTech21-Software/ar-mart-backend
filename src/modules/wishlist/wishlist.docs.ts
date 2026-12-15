import {
  errorResponses,
  paginatedResponse,
  registry,
  successResponse,
} from '../../docs/registry.js';
import { ProductSummarySchema } from '../catalog/product-summary.js';
import {
  WishlistIdsSchema,
  WishlistProductParams,
  WishlistQuerySchema,
  WishlistStateSchema,
} from './wishlist.schemas.js';

const SIGNED_IN =
  'Signed-in customers only (login cookies). 401 → call POST /auth/refresh once and retry; still 401 → sign-in page.';
const json = (schema: Parameters<typeof successResponse>[0]) => ({
  content: { 'application/json': { schema: successResponse(schema) } },
});

registry.registerPath({
  method: 'get',
  path: '/api/v1/me/wishlist',
  tags: ['Wishlist'],
  summary: 'Wishlist products',
  description: `Product cards for the wishlist page, newest first, paged. Unpublished products are left out. ${SIGNED_IN}`,
  request: { query: WishlistQuerySchema },
  responses: {
    200: {
      description: 'A page of products',
      content: { 'application/json': { schema: paginatedResponse(ProductSummarySchema) } },
    },
    ...errorResponses(400, 401, 429),
  },
});

registry.registerPath({
  method: 'get',
  path: '/api/v1/me/wishlist/ids',
  tags: ['Wishlist'],
  summary: 'Wishlisted product ids',
  description:
    'All ids at once: fill the heart on any ProductCard whose id is in the list, and show `count` on the header badge. ' +
    `Product lists themselves are the same for everyone (so they can be cached). ${SIGNED_IN}`,
  responses: {
    200: { description: 'Ids and count', ...json(WishlistIdsSchema) },
    ...errorResponses(401, 429),
  },
});

registry.registerPath({
  method: 'put',
  path: '/api/v1/me/wishlist/{productId}',
  tags: ['Wishlist'],
  summary: 'Add to the wishlist',
  description: `Safe to repeat. Unknown or unpublished product → 404. At most 200 products (409). ${SIGNED_IN}`,
  request: { params: WishlistProductParams },
  responses: {
    200: { description: 'Now in the wishlist', ...json(WishlistStateSchema) },
    ...errorResponses(400, 401, 404, 409, 429),
  },
});

registry.registerPath({
  method: 'delete',
  path: '/api/v1/me/wishlist/{productId}',
  tags: ['Wishlist'],
  summary: 'Remove from the wishlist',
  description: `Safe to repeat (not in the wishlist → still 200). ${SIGNED_IN}`,
  request: { params: WishlistProductParams },
  responses: {
    200: { description: 'No longer in the wishlist', ...json(WishlistStateSchema) },
    ...errorResponses(400, 401, 429),
  },
});
