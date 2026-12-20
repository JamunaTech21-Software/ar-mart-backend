import { z } from 'zod';

import { errorResponses, registry, successResponse } from '../../docs/registry.js';
import {
  AdminCategorySchema,
  CategoryIdParams,
  CategoryOrderBody,
  CreateCategoryBody,
  UpdateCategoryBody,
} from './admin-categories.schemas.js';

const json = (schema: z.ZodType) => ({ content: { 'application/json': { schema } } });
const one = (description: string) => ({
  description,
  ...json(successResponse(AdminCategorySchema)),
});
const tree = (description: string) => ({
  description,
  ...json(successResponse(z.array(AdminCategorySchema))),
});

registry.registerPath({
  method: 'get',
  path: '/api/v1/admin/categories',
  tags: ['Admin'],
  summary: 'Categories (PDF 17)',
  description:
    'The whole tree in menu order, also categories not in the menu. Not paginated: search in the frontend. `productCount` ' +
    'counts drafts too, so it can be higher than in the shop.',
  responses: { 200: tree('Top-level categories with children'), ...errorResponses(401, 403, 429) },
});

registry.registerPath({
  method: 'post',
  path: '/api/v1/admin/categories',
  tags: ['Admin'],
  summary: 'Add a category',
  description:
    'Goes to the end of its level. Image or icon, not both; upload an image first with ' +
    'POST /uploads/images?folder=categories. Same English name at the same level, or a slug already used → 409.',
  request: { body: json(CreateCategoryBody) },
  responses: { 201: one('Category added'), ...errorResponses(400, 401, 403, 409, 429) },
});

registry.registerPath({
  method: 'put',
  path: '/api/v1/admin/categories/order',
  tags: ['Admin'],
  summary: 'Change the order of one level',
  description:
    'Send every id of the level (the top level, or the sub-categories of one parent) in the new order. The shop menu and the ' +
    'home page tiles follow it. List not complete (someone added or removed a category) → 409: load the list again.',
  request: { body: json(CategoryOrderBody) },
  responses: { 200: tree('The new tree'), ...errorResponses(400, 401, 403, 409, 429) },
});

registry.registerPath({
  method: 'patch',
  path: '/api/v1/admin/categories/{id}',
  tags: ['Admin'],
  summary: 'Change a category',
  description:
    'Send only what changes. An image replaces the icon and the other way round. With a new parent it goes to the end of that ' +
    'level; a category with sub-categories stays at the top → 409. A new slug changes the address in the shop and in Google ' +
    '(warn first); links on the home page and in the footer are updated. The slug of Combo offers cannot change → 409.',
  request: { params: CategoryIdParams, body: json(UpdateCategoryBody) },
  responses: { 200: one('Changed'), ...errorResponses(400, 401, 403, 404, 409, 429) },
});

registry.registerPath({
  method: 'delete',
  path: '/api/v1/admin/categories/{id}',
  tags: ['Admin'],
  summary: 'Delete an empty category',
  description:
    'With products (drafts too) or sub-categories → 409, with `details: { subcategories, products }`. Combo offers → 409.',
  request: { params: CategoryIdParams },
  responses: {
    204: { description: 'Deleted' },
    ...errorResponses(400, 401, 403, 404, 409, 429),
  },
});
