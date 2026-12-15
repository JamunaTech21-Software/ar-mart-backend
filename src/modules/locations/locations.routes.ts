import { type Response, Router } from 'express';

import { sendOk } from '../../lib/http/response.js';
import { parseRequest } from '../../lib/http/validate.js';
import { prisma } from '../../lib/prisma.js';
import { DistrictsQuerySchema, ThanasQuerySchema } from './locations.schemas.js';
import { districtsOf, loadLocations, publicDivisions, thanasOf } from './locations.service.js';

export const locationsRouter = Router();

/** Fixed data (changes only with a migration): browsers and CDNs may keep it for a day. */
const cacheForADay = (res: Response) => res.set('Cache-Control', 'public, max-age=86400');

/** GET /api/v1/locations/divisions — the 8 divisions, A–Z. */
locationsRouter.get('/locations/divisions', async (_req, res) => {
  cacheForADay(res);
  sendOk(res, publicDivisions(await loadLocations(prisma)));
});

/** GET /api/v1/locations/districts?division=6 — districts of a division (all 64 without it). */
locationsRouter.get('/locations/districts', async (req, res) => {
  const { query } = parseRequest(req, { query: DistrictsQuerySchema });
  cacheForADay(res);
  sendOk(res, districtsOf(await loadLocations(prisma), query.division));
});

/** GET /api/v1/locations/thanas?district=47 — thanas/upazilas of a district (city areas first). */
locationsRouter.get('/locations/thanas', async (req, res) => {
  const { query } = parseRequest(req, { query: ThanasQuerySchema });
  cacheForADay(res);
  sendOk(res, thanasOf(await loadLocations(prisma), query.district));
});
