import { z } from 'zod';

import { AdminProductsQuery } from './admin-products.schemas.js';

export const ProductExportQuery = AdminProductsQuery.omit({ page: true, limit: true });

export const ImportQuery = z
  .object({
    check: z
      .stringbool()
      .default(false)
      .meta({ description: 'true = only read the file and report; nothing is saved' }),
    token: z.string().max(100).optional().meta({
      description: 'To save: the `token` from the check of the same file',
    }),
  })
  .refine((q) => q.check || q.token !== undefined, {
    error: 'check the file first, then send the token from that answer',
    path: ['token'],
  });

export const ImportFileBody = z.object({
  file: z.string().meta({ format: 'binary', description: 'CSV, at most 5 MB and 2,000 rows' }),
});

export const ImportReportSchema = z
  .object({
    newProducts: z
      .array(
        z.object({
          slug: z.string(),
          nameBn: z.string(),
          nameEn: z.string(),
          skus: z.array(z.string()),
        }),
      )
      .meta({ description: 'They come in as drafts, because they have no image yet' }),
    changes: z.array(
      z.object({
        row: z.number().int().meta({ description: 'Row in the spreadsheet; the header is row 1' }),
        sku: z.string(),
        product: z.string(),
        isNewSize: z.boolean().meta({ description: 'A new size of a product that exists' }),
        fields: z.array(
          z.object({
            column: z.string().meta({ example: 'Price' }),
            from: z.string().meta({ example: '180' }),
            to: z.string().meta({ example: '190' }),
          }),
        ),
      }),
    ),
    unchangedRows: z.number().int(),
    errors: z.array(
      z.object({
        row: z.number().int(),
        column: z.string().nullable(),
        message: z.string().meta({ example: '"abc" is not a number' }),
      }),
    ),
    token: z
      .string()
      .nullable()
      .meta({ description: 'Send it to save. null = there are errors, or nothing would change' }),
  })
  .meta({ id: 'ProductImportReport' });

export const ImportResultSchema = z
  .object({
    newProducts: z.number().int(),
    changedProducts: z.number().int(),
    changedRows: z.number().int(),
    unchangedRows: z.number().int(),
  })
  .meta({ id: 'ProductImportResult' });
