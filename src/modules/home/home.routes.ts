import { Router } from 'express';

import { paginationMeta, sendOk } from '../../lib/http/response.js';
import { parseRequest } from '../../lib/http/validate.js';
import { prisma } from '../../lib/prisma.js';
import { fetchHomeData, justForYouPage } from './home.repository.js';
import { JustForYouQuerySchema } from './home.schemas.js';
import { buildHome, summaries } from './home.service.js';

export const homeRouter = Router();

/** GET /api/v1/home — every enabled home section, in order, with its content. */
homeRouter.get('/home', async (_req, res) => {
  sendOk(res, buildHome(await fetchHomeData(prisma, new Date())));
});

/** GET /api/v1/home/just-for-you?page=2 — the "load more" pages of "Just for you". */
homeRouter.get('/home/just-for-you', async (req, res) => {
  const { query } = parseRequest(req, { query: JustForYouQuerySchema });
  const { rows, total } = await justForYouPage(prisma, query.page, query.limit, new Date());
  sendOk(res, summaries(rows), paginationMeta(query.page, query.limit, total));
});
