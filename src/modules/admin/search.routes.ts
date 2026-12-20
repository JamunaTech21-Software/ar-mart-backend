import { Router } from 'express';

import { sendOk } from '../../lib/http/response.js';
import { parseRequest } from '../../lib/http/validate.js';
import { prisma } from '../../lib/prisma.js';
import { AdminSearchQuery } from './search.schemas.js';
import { adminSearch } from './search.service.js';

/** GET /admin/search?q= — orders, products and customers (PDF 12). Mounted after requireStaff. */
export const searchRouter = Router();

searchRouter.get('/search', async (req, res) => {
  const { query } = parseRequest(req, { query: AdminSearchQuery });
  sendOk(res, await adminSearch(prisma, query.q));
});
