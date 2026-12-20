import { Router } from 'express';

import { sendCreated, sendNoContent, sendOk } from '../../lib/http/response.js';
import { parseRequest } from '../../lib/http/validate.js';
import { logger } from '../../lib/logger.js';
import { prisma } from '../../lib/prisma.js';
import { requirePermission, staffOf } from '../admin/admin.middleware.js';
import {
  CategoryIdParams,
  CategoryOrderBody,
  CreateCategoryBody,
  UpdateCategoryBody,
} from './admin-categories.schemas.js';
import {
  createCategory,
  deleteCategory,
  getAdminCategory,
  listAdminCategories,
  orderCategories,
  updateCategory,
} from './admin-categories.service.js';

/** Categories page (PDF 17). Mounted under /admin after requireStaff. */
export const adminCategoriesRouter = Router();
adminCategoriesRouter.use('/categories', requirePermission('categories'));

/** GET /admin/categories — the tree, also categories not in the menu. */
adminCategoriesRouter.get('/categories', async (_req, res) => {
  sendOk(res, await listAdminCategories(prisma));
});

/** POST /admin/categories — add one at the end of its level. */
adminCategoriesRouter.post('/categories', async (req, res) => {
  const { body } = parseRequest(req, { body: CreateCategoryBody });
  const categoryId = await createCategory(prisma, body);
  logger.info({ byStaffId: staffOf(req).admin.id, categoryId }, 'Category created');
  sendCreated(res, await getAdminCategory(prisma, categoryId));
});

/** PUT /admin/categories/order — the new order of one level. */
adminCategoriesRouter.put('/categories/order', async (req, res) => {
  const { body } = parseRequest(req, { body: CategoryOrderBody });
  await orderCategories(prisma, body);
  logger.info({ byStaffId: staffOf(req).admin.id, parentId: body.parentId }, 'Categories ordered');
  sendOk(res, await listAdminCategories(prisma));
});

/** PATCH /admin/categories/:id — only the fields sent. */
adminCategoriesRouter.patch('/categories/:id', async (req, res) => {
  const { params, body } = parseRequest(req, {
    params: CategoryIdParams,
    body: UpdateCategoryBody,
  });
  await updateCategory(prisma, params.id, body);
  logger.info({ byStaffId: staffOf(req).admin.id, categoryId: params.id }, 'Category changed');
  sendOk(res, await getAdminCategory(prisma, params.id));
});

/** DELETE /admin/categories/:id — only an empty one. */
adminCategoriesRouter.delete('/categories/:id', async (req, res) => {
  const { params } = parseRequest(req, { params: CategoryIdParams });
  await deleteCategory(prisma, params.id);
  logger.info({ byStaffId: staffOf(req).admin.id, categoryId: params.id }, 'Category deleted');
  sendNoContent(res);
});
