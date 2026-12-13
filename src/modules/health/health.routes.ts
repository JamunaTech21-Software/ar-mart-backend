import { Router } from 'express';

import { config } from '../../config/env.js';
import { appVersion } from '../../config/version.js';
import { AppError, ErrorCode } from '../../lib/http/errors.js';
import { sendOk } from '../../lib/http/response.js';
import { prisma } from '../../lib/prisma.js';
import type { Health } from './health.schemas.js';
import { checkDatabase } from './health.service.js';

export const healthRouter = Router();

/**
 * GET /api/v1/health — used by Docker, the server's monitoring and the frontend team.
 * 200 when the API and database work; 503 SERVICE_UNAVAILABLE when the database does not answer.
 */
healthRouter.get('/health', async (req, res) => {
  const database = await checkDatabase(prisma);
  if (database.status === 'down') {
    req.log.error({ reason: database.reason }, 'Health check: database is down');
    throw new AppError(503, ErrorCode.SERVICE_UNAVAILABLE, 'Database is not available', {
      database: { status: 'down' },
    });
  }
  const body: Health = {
    status: 'ok',
    version: appVersion,
    env: config.env,
    uptimeSeconds: Math.round(process.uptime()),
    time: new Date().toISOString(),
    database,
  };
  sendOk(res, body);
});
