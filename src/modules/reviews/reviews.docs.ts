import { errorResponses, registry, successResponse } from '../../docs/registry.js';
import { ProductSlugParamsSchema } from '../catalog/product-detail.schemas.js';
import { WriteReviewBody, WrittenReviewSchema } from './reviews.schemas.js';

registry.registerPath({
  method: 'post',
  path: '/api/v1/products/{slug}/reviews',
  tags: ['Catalog'],
  summary: 'Write a review',
  description:
    '"Write a review" on the product page (PDF 03). Signed-in customers only (401 → refresh once and retry; guests → sign-in page). ' +
    'One review per customer per product (a second → 409). Saved as PENDING: show "Thanks! Your review will appear after approval". ' +
    'The author name is the profile name. 10 reviews per customer per hour.',
  request: {
    params: ProductSlugParamsSchema,
    body: { content: { 'application/json': { schema: WriteReviewBody } } },
  },
  responses: {
    201: {
      description: 'Saved, waiting for approval',
      content: { 'application/json': { schema: successResponse(WrittenReviewSchema) } },
    },
    ...errorResponses(400, 401, 404, 409, 429),
  },
});
