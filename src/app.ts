import express, { type Express } from 'express';

import { config } from './config/env.js';
import { appVersion } from './config/version.js';
import { docsRouter } from './docs/docs.routes.js';
import { sendOk } from './lib/http/response.js';
import { errorHandler } from './middleware/error-handler.js';
import { notFoundHandler } from './middleware/not-found.js';
import { requestLogger } from './middleware/request-logger.js';
import { corsMiddleware, rateLimiter, securityHeaders } from './middleware/security.js';
import { webhookRouter } from './modules/payments/webhook.routes.js';
import { apiRouter } from './routes.js';

export interface AppOptions {
  /** Override the general /api rate limit (tests). */
  rateLimit?: { windowMs: number; max: number; internalKey?: string | null };
  /** Override allowed CORS origins (tests). */
  corsOrigins?: readonly string[];
  /** Override TRUST_PROXY (tests). */
  trustProxy?: number;
  /** Override API_DOCS (tests). */
  apiDocs?: boolean;
}

/**
 * Builds the Express application. Kept separate from server.ts so tests can
 * import the app without opening a port.
 */
export function createApp(options: AppOptions = {}): Express {
  const app = express();

  app.disable('x-powered-by');
  app.set('trust proxy', options.trustProxy ?? config.trustProxy);

  app.use(requestLogger());
  app.use(securityHeaders());
  app.use(webhookRouter);
  app.use(corsMiddleware(options.corsOrigins));
  app.use(express.json({ limit: '1mb' }));
  app.use(express.urlencoded({ extended: true, limit: '1mb' }));

  app.get('/', (_req, res) => {
    sendOk(res, { name: 'AR Mart API', version: appVersion });
  });

  // Uploaded images: {PUBLIC_URL}/uploads/<path>. Names are random and files never change,
  // so browsers and CDNs may cache them for a year. Missing files fall through to the JSON 404.
  app.use(
    '/uploads',
    express.static(config.uploads.dir, {
      index: false,
      dotfiles: 'ignore',
      redirect: false,
      immutable: true,
      maxAge: '365d',
    }),
  );

  if (options.apiDocs ?? config.apiDocs) app.use('/api/docs', docsRouter());

  app.use('/api/v1', options.rateLimit ? rateLimiter(options.rateLimit) : rateLimiter(), apiRouter);

  // Must stay last: unmatched routes, then the error handler.
  app.use(notFoundHandler);
  app.use(errorHandler);

  return app;
}
