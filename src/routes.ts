import { Router } from 'express';

import { categoriesRouter } from './modules/catalog/categories.routes.js';
import { storeInfoRouter } from './modules/content/store-info.routes.js';
import { healthRouter } from './modules/health/health.routes.js';
import { homeRouter } from './modules/home/home.routes.js';
import { productsRouter } from './modules/catalog/products.routes.js';
import { seoRouter } from './modules/seo/seo.routes.js';
import { uploadsRouter } from './modules/uploads/uploads.routes.js';

/**
 * All API routes live under /api/v1. Feature modules mount their routers here,
 * and document them in their `<module>.docs.ts` (imported by src/docs/openapi.ts).
 */
export const apiRouter = Router();

apiRouter.use(healthRouter);
apiRouter.use(uploadsRouter);
apiRouter.use(categoriesRouter);
apiRouter.use(storeInfoRouter);
apiRouter.use(homeRouter);
apiRouter.use(productsRouter);
apiRouter.use(seoRouter);
