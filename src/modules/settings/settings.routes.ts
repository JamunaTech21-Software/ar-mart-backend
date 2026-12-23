import { Router } from 'express';

import { sendCreated, sendOk } from '../../lib/http/response.js';
import { parseRequest } from '../../lib/http/validate.js';
import { prisma } from '../../lib/prisma.js';
import { requirePermission, staffOf } from '../admin/admin.middleware.js';
import {
  CreateZoneBody,
  DeliveryPaymentsBody,
  StoreDetailsBody,
  UpdateZoneBody,
  ZoneIdParams,
} from './settings.schemas.js';
import {
  createZone,
  getDeliveryPayments,
  getStoreDetails,
  listZones,
  saveDeliveryPayments,
  saveStoreDetails,
  updateZone,
} from './settings.service.js';

/** Settings (PDF 21), owner only. Mounted under /admin after requireStaff. */
export const settingsRouter = Router();
settingsRouter.use(
  ['/delivery-zones', '/settings/delivery-payments', '/settings/store'],
  requirePermission('settings'),
);

settingsRouter.get('/delivery-zones', async (_req, res) => {
  sendOk(res, await listZones(prisma));
});

settingsRouter.post('/delivery-zones', async (req, res) => {
  const { body } = parseRequest(req, { body: CreateZoneBody });
  sendCreated(res, await createZone(prisma, staffOf(req).admin.id, body));
});

settingsRouter.patch('/delivery-zones/:id', async (req, res) => {
  const { params, body } = parseRequest(req, { params: ZoneIdParams, body: UpdateZoneBody });
  sendOk(res, await updateZone(prisma, staffOf(req).admin.id, params.id, body));
});

settingsRouter.get('/settings/delivery-payments', async (_req, res) => {
  sendOk(res, await getDeliveryPayments(prisma));
});

settingsRouter.put('/settings/delivery-payments', async (req, res) => {
  const { body } = parseRequest(req, { body: DeliveryPaymentsBody });
  sendOk(res, await saveDeliveryPayments(prisma, staffOf(req).admin.id, body));
});

settingsRouter.get('/settings/store', async (_req, res) => {
  sendOk(res, await getStoreDetails(prisma));
});

settingsRouter.put('/settings/store', async (req, res) => {
  const { body } = parseRequest(req, { body: StoreDetailsBody });
  sendOk(res, await saveStoreDetails(prisma, staffOf(req).admin.id, body));
});
