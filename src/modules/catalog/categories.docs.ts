import { z } from 'zod';

import { errorResponses, registry, successResponse } from '../../docs/registry.js';
import {
  CategoryDetailSchema,
  CategoryNodeSchema,
  CategorySlugParamsSchema,
} from './categories.schemas.js';

registry.registerPath({
  method: 'get',
  path: '/api/v1/categories',
  tags: ['Catalog'],
  summary: 'Category tree',
  description:
    'All categories as a tree, in menu order (admin drag order, PDF 17). Use it for the "All categories" mega ' +
    'menu (whole tree), the category nav bar (top-level categories with showInMenu) and category tiles. ' +
    'productCount counts published products including sub-categories. Names are returned in Bangla and English.',
  responses: {
    200: {
      description: 'Top-level categories, each with its children',
      content: { 'application/json': { schema: successResponse(z.array(CategoryNodeSchema)) } },
    },
    ...errorResponses(429),
  },
});

registry.registerPath({
  method: 'get',
  path: '/api/v1/categories/{slug}',
  tags: ['Catalog'],
  summary: 'One category',
  description:
    'A category with its sub-categories (PDF 02 sidebar, with counts), its parent and the breadcrumb ' +
    '(e.g. Spices › Ground spices). The products themselves come from GET /api/v1/products (AM-25).',
  request: { params: CategorySlugParamsSchema },
  responses: {
    200: {
      description: 'The category',
      content: { 'application/json': { schema: successResponse(CategoryDetailSchema) } },
    },
    ...errorResponses(400, 404, 429),
  },
});
