import { type RequestHandler, type Response, Router } from 'express';
import multer, { MulterError } from 'multer';

import { AppError, badRequest, ErrorCode, validationError } from '../../lib/http/errors.js';
import { sendOk } from '../../lib/http/response.js';
import { parseRequest } from '../../lib/http/validate.js';
import { logger } from '../../lib/logger.js';
import { prisma } from '../../lib/prisma.js';
import { requirePermission, staffOf } from '../admin/admin.middleware.js';
import { ImportQuery, ProductExportQuery } from './admin-products-csv.schemas.js';
import {
  checkImport,
  exampleCsv,
  exportProducts,
  runImport,
} from './admin-products-csv.service.js';

/** Import / Export of the products page (PDF 15). Mounted before /admin/products/:id. */
export const adminProductsCsvRouter = Router();
const allowed = requirePermission('products');

const MAX_BYTES = 5 * 1024 * 1024;
const parseFile = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: MAX_BYTES, files: 1, fields: 5, parts: 10 },
}).single('file');

const oneFile: RequestHandler = (req, res, next) => {
  parseFile(req, res, (error: unknown) => {
    if (!(error instanceof MulterError)) next(error);
    else if (error.code === 'LIMIT_FILE_SIZE') {
      next(new AppError(413, ErrorCode.PAYLOAD_TOO_LARGE, 'The file must be 5 MB or smaller'));
    } else next(badRequest('Send one CSV file in the "file" field'));
  });
};

const sendCsv = (res: Response, name: string, csv: string) => {
  res
    .type('text/csv; charset=utf-8')
    .set('Content-Disposition', `attachment; filename="${name}.csv"`)
    .send(csv);
};

/** GET /admin/products/export — the list with its filters, one row per size. */
adminProductsCsvRouter.get('/products/export', allowed, async (req, res) => {
  const { query } = parseRequest(req, { query: ProductExportQuery });
  const today = new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Dhaka' });
  sendCsv(res, `ar-mart-products-${today}`, await exportProducts(prisma, query));
});

/** GET /admin/products/import/example — only the column names. */
adminProductsCsvRouter.get('/products/import/example', allowed, (_req, res) => {
  sendCsv(res, 'ar-mart-products-example', exampleCsv());
});

/** POST /admin/products/import?check=true, then ?token=… with the same file. */
adminProductsCsvRouter.post('/products/import', allowed, oneFile, async (req, res) => {
  const { query } = parseRequest(req, { query: ImportQuery });
  if (!req.file) {
    throw validationError([{ location: 'body', path: 'file', message: 'Choose a CSV file' }]);
  }
  if (query.check || query.token === undefined) {
    sendOk(res, await checkImport(prisma, req.file.buffer));
    return;
  }
  const result = await runImport(prisma, req.file.buffer, query.token);
  logger.info({ byStaffId: staffOf(req).admin.id, ...result }, 'Products imported');
  sendOk(res, result);
});
