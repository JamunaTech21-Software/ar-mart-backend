import { Router } from 'express';

import { sendOk } from '../../lib/http/response.js';
import { prisma } from '../../lib/prisma.js';
import { getStoreInfo } from './store-info.service.js';

export const storeInfoRouter = Router();

/** GET /api/v1/store-info — contact details, footer, delivery box and announcement bar. */
storeInfoRouter.get('/store-info', async (_req, res) => {
  sendOk(res, await getStoreInfo(prisma));
});
