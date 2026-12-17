import { z } from 'zod';

import {
  errorResponses,
  paginatedResponse,
  registry,
  successResponse,
} from '../../docs/registry.js';
import {
  ProductDetailSchema,
  ProductSlugParamsSchema,
  ReviewSchema,
  ReviewsQuerySchema,
} from './product-detail.schemas.js';
import { ProductSummarySchema } from './product-summary.js';
import { ProductListMetaSchema, ProductListQuerySchema } from './products.schemas.js';

registry.registerPath({
  method: 'get',
  path: '/api/v1/products',
  tags: ['Catalog'],
  summary: 'Product list and search',
  description:
    'The category page, the /offers page and search results (PDF 02). Only published products. ' +
    '**Category page:** `?category=spices`. **Offers:** `?onOffer=true`. **Search (header):** `?q=chili&category=spices` ' +
    '(category optional). Filters combine with AND; list values are comma-separated. Prices are in Taka. ' +
    '`meta.facets` has the filter options with counts and the price slider limits. When a weight, price, stock ' +
    'or offer filter rules out a product’s default variant, the card shows the first variant that matches ' +
    '(e.g. `weight=1000` → the 1 kg pack and its price). During a flash sale `variant.flashSale.salePrice` is ' +
    'the price charged, and the price filter, offer filter and price sorting use it.',
  request: { query: ProductListQuerySchema },
  responses: {
    200: {
      description: 'A page of product cards',
      content: {
        'application/json': {
          schema: z.object({
            success: z.literal(true),
            data: z.array(ProductSummarySchema),
            meta: ProductListMetaSchema,
          }),
        },
      },
    },
    ...errorResponses(400, 404, 429),
  },
});

registry.registerPath({
  method: 'get',
  path: '/api/v1/products/{slug}',
  tags: ['Catalog'],
  summary: 'Product page',
  description:
    'The product page (PDF 03): names, texts for the Description and Usage & storage tabs (sanitised HTML), ' +
    'breadcrumb, gallery, badges, every weight chip with its own price, discount, stock status and flash-sale price, ' +
    'rating summary with the 5★–1★ breakdown, and up to 4 related products (ProductSummary). Prices in Taka. ' +
    'Drafts and unknown slugs → 404. The delivery box and the WhatsApp link come from GET /api/v1/store-info ' +
    '(deliveryHighlights, whatsappUrl).',
  request: { params: ProductSlugParamsSchema },
  responses: {
    200: {
      description: 'The product',
      content: { 'application/json': { schema: successResponse(ProductDetailSchema) } },
    },
    ...errorResponses(400, 404, 429),
  },
});

registry.registerPath({
  method: 'get',
  path: '/api/v1/products/{slug}/reviews',
  tags: ['Catalog'],
  summary: 'Product reviews',
  description: 'The Reviews tab (PDF 03): approved reviews only, newest first, paged.',
  request: { params: ProductSlugParamsSchema, query: ReviewsQuerySchema },
  responses: {
    200: {
      description: 'A page of reviews',
      content: { 'application/json': { schema: paginatedResponse(ReviewSchema) } },
    },
    ...errorResponses(400, 404, 429),
  },
});
