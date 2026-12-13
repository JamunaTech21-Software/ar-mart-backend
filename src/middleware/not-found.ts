import type { RequestHandler } from 'express';

import { notFound } from '../lib/http/errors.js';

/** Last route: any request that matched nothing gets a 404 in the standard error shape. */
export const notFoundHandler: RequestHandler = (req, _res, next) => {
  next(notFound(`Route ${req.method} ${req.path} not found`));
};
