import { Router } from 'express';

import { healthRouter } from './modules/health/health.routes.js';
import { uploadsRouter } from './modules/uploads/uploads.routes.js';

/**
 * All API routes live under /api/v1. Feature modules mount their routers here,
 * and document them in their `<module>.docs.ts` (imported by src/docs/openapi.ts).
 */
export const apiRouter = Router();

apiRouter.use(healthRouter);
apiRouter.use(uploadsRouter);
