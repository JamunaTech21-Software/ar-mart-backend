import { Router } from 'express';

import { paginationMeta, sendCreated, sendNoContent, sendOk } from '../../lib/http/response.js';
import { parseRequest } from '../../lib/http/validate.js';
import { logger } from '../../lib/logger.js';
import { prisma } from '../../lib/prisma.js';
import { requirePermission, staffOf } from '../admin/admin.middleware.js';
import {
  CreateBrandBody,
  CreateProductBody,
  TagsQuery,
  UpdateProductBody,
} from './admin-product-form.schemas.js';
import {
  createBrand,
  createProduct,
  getProductForm,
  listBrands,
  previewProduct,
  suggestTags,
  updateProduct,
} from './admin-product-form.service.js';
import {
  AdminProductsQuery,
  BulkProductsBody,
  ProductIdParams,
  ProductStatusBody,
} from './admin-products.schemas.js';
import {
  bulkProducts,
  deleteProduct,
  listAdminProducts,
  setProductStatus,
} from './admin-products.service.js';

/** Products page (PDF 15). Mounted under /admin after requireStaff. */
export const adminProductsRouter = Router();
adminProductsRouter.use(['/products', '/brands', '/tags'], requirePermission('products'));

/** GET /admin/products — search, filters, pages; drafts too. */
adminProductsRouter.get('/products', async (req, res) => {
  const { query } = parseRequest(req, { query: AdminProductsQuery });
  const { rows, total, summary } = await listAdminProducts(prisma, query);
  sendOk(res, rows, { ...paginationMeta(query.page, query.limit, total), summary });
});

/** POST /admin/products/bulk — the checkboxes: publish, unpublish or delete. */
adminProductsRouter.post('/products/bulk', async (req, res) => {
  const { body } = parseRequest(req, { body: BulkProductsBody });
  const result = await bulkProducts(prisma, body);
  logger.info(
    { byStaffId: staffOf(req).admin.id, action: body.action, productIds: result.done },
    'Products changed together',
  );
  sendOk(res, result);
});

/** PATCH /admin/products/:id/status — the "Published" switch. */
adminProductsRouter.patch('/products/:id/status', async (req, res) => {
  const { params, body } = parseRequest(req, { params: ProductIdParams, body: ProductStatusBody });
  const row = await setProductStatus(prisma, params.id, body.status);
  logger.info(
    { byStaffId: staffOf(req).admin.id, productId: params.id, status: body.status },
    'Product status changed',
  );
  sendOk(res, row);
});

/** DELETE /admin/products/:id */
adminProductsRouter.delete('/products/:id', async (req, res) => {
  const { params } = parseRequest(req, { params: ProductIdParams });
  await deleteProduct(prisma, params.id);
  logger.info({ byStaffId: staffOf(req).admin.id, productId: params.id }, 'Product deleted');
  sendNoContent(res);
});

/** POST /admin/products — the form of PDF 16. */
adminProductsRouter.post('/products', async (req, res) => {
  const { body } = parseRequest(req, { body: CreateProductBody });
  const product = await createProduct(prisma, body);
  logger.info({ byStaffId: staffOf(req).admin.id, productId: product.id }, 'Product created');
  sendCreated(res, product);
});

/** GET /admin/products/:id — everything in the form. */
adminProductsRouter.get('/products/:id', async (req, res) => {
  const { params } = parseRequest(req, { params: ProductIdParams });
  sendOk(res, await getProductForm(prisma, params.id));
});

/** PUT /admin/products/:id — saves the whole form. */
adminProductsRouter.put('/products/:id', async (req, res) => {
  const { params, body } = parseRequest(req, { params: ProductIdParams, body: UpdateProductBody });
  const product = await updateProduct(prisma, params.id, body);
  logger.info({ byStaffId: staffOf(req).admin.id, productId: params.id }, 'Product saved');
  sendOk(res, product);
});

/** GET /admin/products/:id/preview — like GET /products/:slug, drafts too. */
adminProductsRouter.get('/products/:id/preview', async (req, res) => {
  const { params } = parseRequest(req, { params: ProductIdParams });
  sendOk(res, await previewProduct(prisma, params.id));
});

adminProductsRouter.get('/brands', async (_req, res) => {
  sendOk(res, await listBrands(prisma));
});

adminProductsRouter.post('/brands', async (req, res) => {
  const { body } = parseRequest(req, { body: CreateBrandBody });
  const brand = await createBrand(prisma, body.name);
  logger.info({ byStaffId: staffOf(req).admin.id, brandId: brand.id }, 'Brand created');
  sendCreated(res, brand);
});

adminProductsRouter.get('/tags', async (req, res) => {
  const { query } = parseRequest(req, { query: TagsQuery });
  sendOk(res, await suggestTags(prisma, query.q));
});
