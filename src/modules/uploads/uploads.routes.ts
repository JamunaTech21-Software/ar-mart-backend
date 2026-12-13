import { type RequestHandler, Router } from 'express';
import multer, { MulterError } from 'multer';

import { config } from '../../config/env.js';
import { AppError, ErrorCode, validationError } from '../../lib/http/errors.js';
import { sendCreated } from '../../lib/http/response.js';
import { parseRequest } from '../../lib/http/validate.js';
import { maxSizeLabel, saveImage } from './storage.service.js';
import { MAX_FILES_PER_REQUEST, UploadQuerySchema } from './uploads.schemas.js';

export const uploadsRouter = Router();

/**
 * Admin-only feature. Admin sign-in arrives in Phase 5; until then uploads are refused in
 * production so nobody can fill the server's disk. Locally (development) they work for testing.
 */
const uploadsAllowed: RequestHandler = (_req, _res, next) => {
  if (config.isProduction) {
    next(new AppError(403, ErrorCode.FORBIDDEN, 'Uploads require an admin account'));
    return;
  }
  next();
};

const parseMultipart = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: config.uploads.maxBytes, files: MAX_FILES_PER_REQUEST, fields: 5, parts: 20 },
}).array('files', MAX_FILES_PER_REQUEST);

/** Runs multer and turns its errors into the standard API errors. */
const multipart: RequestHandler = (req, res, next) => {
  parseMultipart(req, res, (error: unknown) => {
    if (error instanceof MulterError) {
      switch (error.code) {
        case 'LIMIT_FILE_SIZE':
          next(
            new AppError(
              413,
              ErrorCode.PAYLOAD_TOO_LARGE,
              `Each file must be ${maxSizeLabel()} or smaller`,
            ),
          );
          return;
        case 'LIMIT_FILE_COUNT':
        case 'LIMIT_UNEXPECTED_FILE':
          next(
            validationError([
              {
                location: 'body',
                path: 'files',
                message: `Send 1 to ${String(MAX_FILES_PER_REQUEST)} images in the "files" field`,
              },
            ]),
          );
          return;
        default:
          next(new AppError(400, ErrorCode.BAD_REQUEST, 'Invalid upload'));
          return;
      }
    }
    next(error);
  });
};

/** POST /api/v1/uploads/images?folder=products — multipart field "files" (1–10 images). */
uploadsRouter.post('/uploads/images', uploadsAllowed, multipart, async (req, res) => {
  const { query } = parseRequest(req, { query: UploadQuerySchema });
  const files = Array.isArray(req.files) ? req.files : [];
  if (files.length === 0) {
    throw validationError([
      { location: 'body', path: 'files', message: 'Choose at least one image' },
    ]);
  }
  const stored = [];
  for (const file of files) stored.push(await saveImage(file.buffer, query.folder));
  sendCreated(res, stored);
});
