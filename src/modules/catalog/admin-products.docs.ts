import { z } from 'zod';

import { errorResponses, registry, successResponse } from '../../docs/registry.js';
import {
  BrandSchema,
  CreateBrandBody,
  CreateProductBody,
  ProductFormSchema,
  TagsQuery,
  UpdateProductBody,
} from './admin-product-form.schemas.js';
import { ProductDetailSchema } from './product-detail.schemas.js';
import {
  AdminProductRowSchema,
  AdminProductsMetaSchema,
  AdminProductsQuery,
  BulkProductsBody,
  BulkResultSchema,
  ProductIdParams,
  ProductStatusBody,
} from './admin-products.schemas.js';

const json = (schema: z.ZodType) => ({ content: { 'application/json': { schema } } });

registry.registerPath({
  method: 'get',
  path: '/api/v1/admin/products',
  tags: ['Admin'],
  summary: 'Product table (PDF 15)',
  description:
    'One row per product, drafts too, newest first. Search and the stock filter look at every size; the row shows the ' +
    'default size (`sizes[0]`). `meta.total` is for "Showing 1–8 of 64", `meta.summary` for the line under the title.',
  request: { query: AdminProductsQuery },
  responses: {
    200: {
      description: 'One page',
      ...json(
        z.object({
          success: z.literal(true),
          data: z.array(AdminProductRowSchema),
          meta: AdminProductsMetaSchema,
        }),
      ),
    },
    ...errorResponses(400, 401, 403, 404, 429),
  },
});

registry.registerPath({
  method: 'patch',
  path: '/api/v1/admin/products/{id}/status',
  tags: ['Admin'],
  summary: 'Publish or hide a product',
  description:
    'A product without a Bangla or English name, image, or default size with a price → 409 `PRODUCT_INCOMPLETE` with ' +
    '`details.missing`. A hidden product leaves the shop at once; shoppers who have it in the cart are told so.',
  request: { params: ProductIdParams, body: json(ProductStatusBody) },
  responses: {
    200: { description: 'The changed row', ...json(successResponse(AdminProductRowSchema)) },
    ...errorResponses(400, 401, 403, 404, 409, 429),
  },
});

registry.registerPath({
  method: 'delete',
  path: '/api/v1/admin/products/{id}',
  tags: ['Admin'],
  summary: 'Delete a product',
  description:
    'For good, with its sizes and reviews; it also leaves carts, wishlists, flash sales and coupons. Orders and invoices ' +
    'stay as they were. Ask first, and offer "Unpublish" as the way to only hide it.',
  request: { params: ProductIdParams },
  responses: {
    204: { description: 'Deleted' },
    ...errorResponses(400, 401, 403, 404, 429),
  },
});

registry.registerPath({
  method: 'post',
  path: '/api/v1/admin/products/bulk',
  tags: ['Admin'],
  summary: 'Publish, unpublish or delete several products',
  description:
    'Up to 100 ids. Does what is possible and answers 200 with `done` and `failed`: show the failed ones with what is missing.',
  request: { body: json(BulkProductsBody) },
  responses: {
    200: { description: 'Result', ...json(successResponse(BulkResultSchema)) },
    ...errorResponses(400, 401, 403, 429),
  },
});

registry.registerPath({
  method: 'post',
  path: '/api/v1/admin/products',
  tags: ['Admin'],
  summary: 'Add a product (PDF 16)',
  description:
    'Saves the whole form in one step, or nothing. A draft needs only `nameBn` and `categoryId` (and an English name or a ' +
    'slug). Wrong fields, a slug or SKU already used → 400 with `details[].path`, e.g. `sizes.1.sku`. Publishing an incomplete ' +
    'product → 409 `PRODUCT_INCOMPLETE`. Texts from the editor are cleaned: paragraphs, h3, bold, italic, underline, lists, ' +
    'links and uploaded images stay.',
  request: { body: json(CreateProductBody) },
  responses: {
    201: { description: 'Product added', ...json(successResponse(ProductFormSchema)) },
    ...errorResponses(400, 401, 403, 409, 429),
  },
});

registry.registerPath({
  method: 'get',
  path: '/api/v1/admin/products/{id}',
  tags: ['Admin'],
  summary: 'One product for the form',
  description: 'Includes cost prices and exact stock: staff only.',
  request: { params: ProductIdParams },
  responses: {
    200: { description: 'The product', ...json(successResponse(ProductFormSchema)) },
    ...errorResponses(400, 401, 403, 404, 429),
  },
});

registry.registerPath({
  method: 'put',
  path: '/api/v1/admin/products/{id}',
  tags: ['Admin'],
  summary: 'Save a product',
  description:
    'Replaces everything, so send every field. `updatedAt` as received: if someone saved the product in between → 409 ' +
    '`CONFLICT`. Sizes without an `id` are new, sizes left out are deleted (and leave carts and flash sales). For an existing ' +
    'size send `stock` and `stockBefore` (the stock the form was opened with): only the difference is applied. A new slug ' +
    'changes the address in the shop and in Google (warn first); links on the home page and in the footer are updated.',
  request: { params: ProductIdParams, body: json(UpdateProductBody) },
  responses: {
    200: { description: 'Saved', ...json(successResponse(ProductFormSchema)) },
    ...errorResponses(400, 401, 403, 404, 409, 429),
  },
});

registry.registerPath({
  method: 'get',
  path: '/api/v1/admin/products/{id}/preview',
  tags: ['Admin'],
  summary: 'Preview the product page',
  description:
    'The same answer as GET /products/{slug}, also for a draft. Shows what is saved. No size yet → 409 `PRODUCT_INCOMPLETE`.',
  request: { params: ProductIdParams },
  responses: {
    200: { description: 'The product page', ...json(successResponse(ProductDetailSchema)) },
    ...errorResponses(400, 401, 403, 404, 409, 429),
  },
});

registry.registerPath({
  method: 'get',
  path: '/api/v1/admin/brands',
  tags: ['Admin'],
  summary: 'Brands for the product form',
  responses: {
    200: { description: 'By name', ...json(successResponse(z.array(BrandSchema))) },
    ...errorResponses(401, 403, 429),
  },
});

registry.registerPath({
  method: 'post',
  path: '/api/v1/admin/brands',
  tags: ['Admin'],
  summary: 'Add a brand',
  description: 'Name already there → 409.',
  request: { body: json(CreateBrandBody) },
  responses: {
    201: { description: 'Brand added', ...json(successResponse(BrandSchema)) },
    ...errorResponses(400, 401, 403, 409, 429),
  },
});

registry.registerPath({
  method: 'get',
  path: '/api/v1/admin/tags',
  tags: ['Admin'],
  summary: 'Tag suggestions',
  description:
    'Up to 10, the most used first. New tags need no request: send them with the product.',
  request: { query: TagsQuery },
  responses: {
    200: { description: 'Tag names', ...json(successResponse(z.array(z.string()))) },
    ...errorResponses(400, 401, 403, 429),
  },
});
