import { z } from 'zod';

import { errorResponses, registry } from '../../docs/registry.js';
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
    '(e.g. `weight=1000` → the 1 kg pack and its price).',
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
