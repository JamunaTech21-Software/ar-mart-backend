import { Router } from 'express';

import { sendCreated, sendOk } from '../../lib/http/response.js';
import { parseRequest } from '../../lib/http/validate.js';
import { prisma } from '../../lib/prisma.js';
import { requirePermission, staffOf } from '../admin/admin.middleware.js';
import { OrderNoParams } from '../payments/payments.schemas.js';
import {
  BulkConsignmentsBody,
  CreateConsignmentBody,
  EditConsignmentBody,
} from './consignments.schemas.js';
import {
  createConsignment,
  createConsignments,
  editConsignment,
  listCouriers,
} from './consignments.service.js';

/** Courier card (PDF 14) and "Send to courier" (PDF 13). Mounted under /admin after requireStaff. */
export const consignmentsRouter = Router();
const mayShip = requirePermission('orders');

/** GET /admin/couriers — the partners for the select field. */
consignmentsRouter.get('/couriers', mayShip, (_req, res) => {
  sendOk(res, listCouriers());
});

/** POST /admin/orders/consignments — the ticked orders, one courier. */
consignmentsRouter.post('/orders/consignments', mayShip, async (req, res) => {
  const { body } = parseRequest(req, { body: BulkConsignmentsBody });
  sendOk(res, await createConsignments(prisma, staffOf(req).admin.id, body));
});

/** POST /admin/orders/:orderNo/consignment — saves the parcel, the order becomes SHIPPED. */
consignmentsRouter.post('/orders/:orderNo/consignment', mayShip, async (req, res) => {
  const { params, body } = parseRequest(req, {
    params: OrderNoParams,
    body: CreateConsignmentBody,
  });
  sendCreated(res, await createConsignment(prisma, staffOf(req).admin.id, params.orderNo, body));
});

/** PATCH /admin/orders/:orderNo/consignment — corrects courier, code or COD amount. */
consignmentsRouter.patch('/orders/:orderNo/consignment', mayShip, async (req, res) => {
  const { params, body } = parseRequest(req, { params: OrderNoParams, body: EditConsignmentBody });
  sendOk(res, await editConsignment(prisma, staffOf(req).admin.id, params.orderNo, body));
});
