import { Router } from 'express';

import { sendOk } from '../../lib/http/response.js';
import { prisma } from '../../lib/prisma.js';
import { getSitemap } from './seo.service.js';

export const seoRouter = Router();

/** GET /api/v1/seo/sitemap — slugs and last-change dates for sitemap.xml. Cached 10 minutes. */
seoRouter.get('/seo/sitemap', async (_req, res) => {
  res.set('Cache-Control', 'public, max-age=600');
  sendOk(res, await getSitemap(prisma));
});
