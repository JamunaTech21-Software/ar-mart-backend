import { z } from 'zod';

import { errorResponses, registry, successResponse } from '../../docs/registry.js';
import { StoredFileSchema, UploadBodySchema, UploadQuerySchema } from './uploads.schemas.js';

registry.registerPath({
  method: 'post',
  path: '/api/v1/uploads/images',
  tags: ['Uploads'],
  summary: 'Upload images',
  description:
    'Uploads 1–10 images (JPG, PNG or WebP, each up to MAX_UPLOAD_MB, 10 MB by default; folder=products: at most 5 MB). The type is checked ' +
    'from the file contents, not the name. Returns the stored path (save it in the database) and public URL. ' +
    'Needs a signed-in staff member (admin cookies, see Admin).',
  request: {
    query: UploadQuerySchema,
    body: { content: { 'multipart/form-data': { schema: UploadBodySchema } } },
  },
  responses: {
    201: {
      description: 'Images stored',
      content: { 'application/json': { schema: successResponse(z.array(StoredFileSchema)) } },
    },
    ...errorResponses(400, 401, 403, 413, 415, 429),
  },
});
