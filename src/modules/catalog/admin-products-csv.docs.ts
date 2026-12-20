import { z } from 'zod';

import { errorResponses, registry, successResponse } from '../../docs/registry.js';
import {
  ImportFileBody,
  ImportQuery,
  ImportReportSchema,
  ImportResultSchema,
  ProductExportQuery,
} from './admin-products-csv.schemas.js';
import { COLUMN_KEYS, COLUMNS } from './product-import.plan.js';

const csv = { content: { 'text/csv': { schema: z.string() } } };

registry.registerPath({
  method: 'get',
  path: '/api/v1/admin/products/export',
  tags: ['Admin'],
  summary: 'Export products as CSV',
  description:
    'Same filters as the list, without pages; one row per size, all sizes of every product found. Opens in Excel with Bangla. ' +
    'Drafts without a size are left out. A plain link works: the answer is a download.',
  request: { query: ProductExportQuery },
  responses: {
    200: { description: 'CSV file', ...csv },
    ...errorResponses(400, 401, 403, 404, 429),
  },
});

registry.registerPath({
  method: 'get',
  path: '/api/v1/admin/products/import/example',
  tags: ['Admin'],
  summary: 'Empty import file',
  responses: {
    200: { description: 'CSV file with only the column names', ...csv },
    ...errorResponses(401, 403, 429),
  },
});

registry.registerPath({
  method: 'post',
  path: '/api/v1/admin/products/import',
  tags: ['Admin'],
  summary: 'Import products from CSV',
  description:
    'Two steps. 1: `?check=true` reads the file, saves nothing and reports new products, changes and errors by row and column. ' +
    '2: the same file with `?token=` from that answer saves everything or nothing. Products changed in between, or the file ' +
    'already imported → 409: check again.\n\n' +
    `Columns, in any order: ${COLUMN_KEYS.map((k) => COLUMNS[k]).join(', ')}. Only SKU is always needed.\n\n` +
    '- A row is matched by SKU. An empty cell or a missing column changes nothing; `-` empties brand, tags, weight, compare-at ' +
    'price or cost.\n' +
    '- A new SKU with the Address of a product adds a size to it. Other new SKUs make new drafts: rows with the same Address ' +
    '(or, without one, the same English name) are sizes of one product.\n' +
    '- Category is a path such as `Spices > Ground spices` (or the slug). Brands must exist. Tags are separated by commas.\n' +
    '- With "Stock at export" only the difference is applied, so units sold since the export are not lost. Without it, Stock is ' +
    'the exact new number.\n' +
    '- Images and long texts are not part of the file, and an import never deletes anything.',
  request: {
    query: ImportQuery,
    body: { content: { 'multipart/form-data': { schema: ImportFileBody } } },
  },
  responses: {
    200: {
      description: 'The report (`check=true`) or the result',
      content: {
        'application/json': {
          schema: successResponse(z.union([ImportReportSchema, ImportResultSchema])),
        },
      },
    },
    ...errorResponses(400, 401, 403, 409, 413, 429),
  },
});
