import { Router } from 'express';

import { paginationMeta, sendCreated, sendOk } from '../../lib/http/response.js';
import { parseRequest } from '../../lib/http/validate.js';
import { prisma } from '../../lib/prisma.js';
import { requirePermission, staffOf } from '../admin/admin.middleware.js';
import {
  CreateCouponBody,
  CreateFlashSaleBody,
  OfferIdParams,
  OffersQuery,
  UpdateCouponBody,
  UpdateFlashSaleBody,
} from './offers.schemas.js';
import {
  createCoupon,
  createFlashSale,
  getCoupon,
  getFlashSale,
  listOffers,
  updateCoupon,
  updateFlashSale,
} from './offers.service.js';

/** Coupons & offers (PDF 19). Mounted under /admin after requireStaff. */
export const offersRouter = Router();
const mayUse = requirePermission('coupons');
offersRouter.use('/coupons', mayUse);
offersRouter.use('/flash-sales', mayUse);

/** GET /admin/coupons — coupons and flash sales, with the tab numbers. */
offersRouter.get('/coupons', async (req, res) => {
  const { query } = parseRequest(req, { query: OffersQuery });
  const { rows, total, tabs } = await listOffers(prisma, query);
  sendOk(res, rows, { ...paginationMeta(query.page, query.limit, total), tabs });
});

offersRouter.post('/coupons', async (req, res) => {
  const { body } = parseRequest(req, { body: CreateCouponBody });
  sendCreated(res, await createCoupon(prisma, staffOf(req).admin.id, body));
});

offersRouter.get('/coupons/:id', async (req, res) => {
  const { params } = parseRequest(req, { params: OfferIdParams });
  sendOk(res, await getCoupon(prisma, params.id));
});

offersRouter.patch('/coupons/:id', async (req, res) => {
  const { params, body } = parseRequest(req, { params: OfferIdParams, body: UpdateCouponBody });
  sendOk(res, await updateCoupon(prisma, staffOf(req).admin.id, params.id, body));
});

offersRouter.post('/flash-sales', async (req, res) => {
  const { body } = parseRequest(req, { body: CreateFlashSaleBody });
  sendCreated(res, await createFlashSale(prisma, staffOf(req).admin.id, body));
});

offersRouter.get('/flash-sales/:id', async (req, res) => {
  const { params } = parseRequest(req, { params: OfferIdParams });
  sendOk(res, await getFlashSale(prisma, params.id));
});

offersRouter.patch('/flash-sales/:id', async (req, res) => {
  const { params, body } = parseRequest(req, { params: OfferIdParams, body: UpdateFlashSaleBody });
  sendOk(res, await updateFlashSale(prisma, staffOf(req).admin.id, params.id, body));
});
