import { z } from 'zod';

import { SLUG_PATTERN } from '../../lib/slug.js';
import { PaginationMetaSchema } from '../../docs/registry.js';
import { STOCK_STATUSES } from './product-summary.js';

const Status = z.enum(['DRAFT', 'PUBLISHED']);
const blank = (v: unknown) => (typeof v === 'string' && v.trim() === '' ? undefined : v);
const optional = <T extends z.ZodType>(schema: T) => z.preprocess(blank, schema.optional());

export const ADMIN_PRODUCTS_PAGE_SIZE = 8;

export const AdminProductsQuery = z.object({
  q: optional(z.string().trim().max(100)).meta({
    description: 'Every word must be in the Bangla or English name or the SKU of any size',
    example: 'chili',
  }),
  category: optional(z.string().regex(SLUG_PATTERN).max(140)).meta({
    description: 'Category slug, with its sub-categories. Unknown → 404',
    example: 'spices',
  }),
  stock: optional(z.enum(STOCK_STATUSES)).meta({
    description:
      'LOW_STOCK or OUT_OF_STOCK: at least one size is low / sold out. IN_STOCK: every size has enough',
  }),
  status: optional(Status),
  page: z.coerce.number().int().min(1).max(10_000).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(ADMIN_PRODUCTS_PAGE_SIZE),
});

export const ProductIdParams = z.object({ id: z.coerce.number().int().positive() });
export const ProductStatusBody = z.object({ status: Status });

export const BulkProductsBody = z.object({
  ids: z
    .array(z.number().int().positive())
    .min(1)
    .max(100)
    .transform((ids) => [...new Set(ids)]),
  action: z.enum(['publish', 'unpublish', 'delete']),
});

/** What a product still needs before it can be published. */
export const MISSING = ['nameBn', 'nameEn', 'image', 'price'] as const;
export type Missing = (typeof MISSING)[number];
const MissingSchema = z.array(z.enum(MISSING));

const Names = { nameBn: z.string(), nameEn: z.string() };

export const AdminProductRowSchema = z
  .object({
    id: z.number().int(),
    slug: z.string().meta({ example: 'chili-powder' }),
    nameBn: z.string().meta({ example: 'মরিচ গুঁড়া' }),
    nameEn: z.string().meta({ example: 'Chili Powder' }),
    imageUrl: z.url().nullable(),
    category: z.object({
      id: z.number().int(),
      slug: z.string().meta({ example: 'ground-spices' }),
      ...Names,
      parent: z
        .object({ id: z.number().int(), slug: z.string(), ...Names })
        .nullable()
        .meta({ description: 'PDF 15 shows this name, or the category itself if it is null' }),
    }),
    status: Status,
    sizes: z
      .array(
        z.object({
          id: z.number().int(),
          isDefault: z.boolean(),
          sku: z.string().meta({ example: 'AM-SP-001' }),
          labelBn: z.string().meta({ example: '২৫০ গ্রাম' }),
          labelEn: z.string().meta({ example: '250g' }),
          price: z.number().meta({ description: 'Taka', example: 180 }),
          compareAtPrice: z.number().nullable().meta({ description: 'Taka', example: 210 }),
          stock: z.number().int().meta({ example: 142 }),
          stockStatus: z.enum(STOCK_STATUSES),
        }),
      )
      .meta({
        description:
          'The default size comes first: the table row shows it. The others explain why a product is found by stock or SKU',
      }),
    missing: MissingSchema.meta({ description: 'Empty = can be published' }),
    updatedAt: z.iso.datetime(),
  })
  .meta({ id: 'AdminProductRow' });
export type AdminProductRow = z.infer<typeof AdminProductRowSchema>;

export const AdminProductsMetaSchema = PaginationMetaSchema.extend({
  summary: z
    .object({
      products: z.number().int().meta({ example: 64 }),
      lowStock: z.number().int().meta({ example: 5 }),
      outOfStock: z.number().int().meta({ example: 2 }),
    })
    .meta({ description: 'Whole shop, whatever the filters: "64 products · 5 low on stock"' }),
}).meta({ id: 'AdminProductsMeta' });

export const BulkResultSchema = z
  .object({
    done: z.array(z.number().int()).meta({ description: 'Ids that were changed or deleted' }),
    failed: z.array(
      z.object({
        id: z.number().int(),
        nameEn: z.string().nullable(),
        reason: z.enum(['INCOMPLETE', 'NOT_FOUND']),
        missing: MissingSchema,
      }),
    ),
  })
  .meta({ id: 'BulkProductsResult' });
export type BulkResult = z.infer<typeof BulkResultSchema>;
