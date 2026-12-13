import { z } from 'zod';

import { UPLOAD_FOLDERS } from './storage.service.js';

export const MAX_FILES_PER_REQUEST = 10;

export const UploadQuerySchema = z.object({
  folder: z.enum(UPLOAD_FOLDERS).meta({
    description: 'Where the images belong',
    example: 'products',
  }),
});

export const StoredFileSchema = z
  .object({
    path: z.string().meta({
      description: 'Relative path; store this in the database',
      example: 'products/2026/12/3f1c2b9e-7a54-4f0e-9a51-2a7d1c0e9b44.jpg',
    }),
    url: z.url().meta({
      description: 'Full public URL of the image',
      example:
        'http://localhost:4100/uploads/products/2026/12/3f1c2b9e-7a54-4f0e-9a51-2a7d1c0e9b44.jpg',
    }),
    mimeType: z.enum(['image/jpeg', 'image/png', 'image/webp']),
    size: z.number().int().meta({ description: 'Bytes', example: 184320 }),
  })
  .meta({ id: 'StoredFile' });

export const UploadBodySchema = z.object({
  files: z
    .array(z.string().meta({ format: 'binary' }))
    .meta({ description: `1 to ${String(MAX_FILES_PER_REQUEST)} images (JPG, PNG or WebP)` }),
});
