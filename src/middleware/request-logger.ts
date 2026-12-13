import { randomUUID } from 'node:crypto';

import type { IncomingMessage, ServerResponse } from 'node:http';
import type { RequestHandler } from 'express';
import { pinoHttp } from 'pino-http';

import { logger } from '../lib/logger.js';

const REQUEST_ID = /^[\w-]{8,64}$/;
/** Health checks hit these every few seconds; logging them is noise. */
const QUIET_PATHS = new Set(['/', '/api/v1/health']);

/**
 * Logs one line per request (method, url, status, time) with a request id.
 * The id is taken from an incoming X-Request-Id (e.g. set by the reverse proxy) when valid,
 * otherwise generated, and is returned in the X-Request-Id response header.
 */
export function requestLogger(): RequestHandler {
  return pinoHttp({
    logger,
    genReqId(req: IncomingMessage, res: ServerResponse) {
      const incoming = req.headers['x-request-id'];
      const id =
        typeof incoming === 'string' && REQUEST_ID.test(incoming) ? incoming : randomUUID();
      res.setHeader('X-Request-Id', id);
      return id;
    },
    autoLogging: {
      ignore: (req) => {
        if (req.method !== 'GET') return false;
        const path = (req.url ?? '').split('?')[0] ?? '';
        // Images are requested constantly by every page view; logging them is noise.
        return QUIET_PATHS.has(path) || path.startsWith('/uploads/');
      },
    },
    customLogLevel(_req, res, error) {
      if (error !== undefined || res.statusCode >= 500) return 'error';
      if (res.statusCode >= 400) return 'warn';
      return 'info';
    },
    serializers: {
      // ip: Express's req.ip, which honours TRUST_PROXY (the client IP from X-Forwarded-For
      // behind the reverse proxy), not the proxy's socket address.
      req: (req: {
        id: unknown;
        method: unknown;
        url: unknown;
        remoteAddress: unknown;
        raw?: { ip?: string };
      }) => ({
        id: req.id,
        method: req.method,
        url: req.url,
        ip: req.raw?.ip ?? req.remoteAddress,
      }),
      res: (res: { statusCode: unknown }) => ({ statusCode: res.statusCode }),
    },
  });
}
