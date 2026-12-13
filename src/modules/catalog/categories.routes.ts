import { Router } from 'express';

import { sendOk } from '../../lib/http/response.js';
import { parseRequest } from '../../lib/http/validate.js';
import { prisma } from '../../lib/prisma.js';
import { CategorySlugParamsSchema } from './categories.schemas.js';
import { categoryDetail, loadCategoryTree } from './categories.service.js';

export const categoriesRouter = Router();

/** GET /api/v1/categories — the whole tree in menu order, with product counts. */
categoriesRouter.get('/categories', async (_req, res) => {
  const tree = await loadCategoryTree(prisma);
  sendOk(res, tree.roots);
});

/** GET /api/v1/categories/:slug — one category with sub-categories, parent and breadcrumb. */
categoriesRouter.get('/categories/:slug', async (req, res) => {
  const { params } = parseRequest(req, { params: CategorySlugParamsSchema });
  const tree = await loadCategoryTree(prisma);
  sendOk(res, categoryDetail(tree, params.slug));
});
