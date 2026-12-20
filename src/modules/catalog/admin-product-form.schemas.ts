import { z } from 'zod';

import { SLUG_PATTERN } from '../../lib/slug.js';
import { UploadPathSchema } from '../content/content.schemas.js';
import { MISSING } from './admin-products.schemas.js';

const Id = z.number().int().positive();
const oneLine = (max: number) => z.string().trim().max(max);
/** Optional text: an empty field is stored as "nothing". */
const maybe = (max: number) =>
  oneLine(max)
    .nullable()
    .transform((v) => (v === '' ? null : v));
const RichText = z
  .string()
  .max(20_000)
  .nullable()
  .meta({ description: 'HTML of the editor; cleaned on the server' });

const Taka = z
  .number()
  .min(0)
  .max(1_000_000)
  .refine((v) => Math.abs(v * 100 - Math.round(v * 100)) < 1e-6, {
    error: 'use at most 2 decimals',
  });
const Units = z.number().int().min(0).max(1_000_000);

/** Lower case, each once. Commas separate tags in import files, so a tag never contains one. */
export const tidyTags = (tags: string[]): string[] => [
  ...new Set(
    tags
      .flatMap((t) => t.split(/[,;]/))
      .map((t) => t.trim().toLowerCase().replace(/\s+/g, ' '))
      .filter(Boolean),
  ),
];

/** Also the rules for the columns of an import file. */
export const sizeFields = {
  id: Id.nullable()
    .default(null)
    .meta({ description: 'null = a new size. Sizes left out are deleted' }),
  labelBn: oneLine(60).min(1).meta({ example: '২৫০ গ্রাম' }),
  labelEn: oneLine(60).min(1).meta({ example: '250g' }),
  weightGrams: z.number().int().min(1).max(1_000_000).nullable().meta({
    description: 'For the weight filter; null if not sold by weight',
    example: 250,
  }),
  sku: oneLine(64)
    .regex(/^[A-Za-z0-9][A-Za-z0-9._/-]*$/, {
      error: 'use letters, digits, hyphens, dots and slashes, without spaces',
    })
    .meta({ example: 'AM-SP-001' }),
  price: Taka.meta({ description: 'Taka', example: 180 }),
  compareAtPrice: Taka.nullable().meta({ description: 'Taka; higher than price', example: 210 }),
  costPrice: Taka.nullable().meta({ description: 'Taka; staff only', example: 128 }),
  stock: Units.meta({ example: 150 }),
  stockBefore: z.number().int().optional().meta({
    description:
      'Needed for an existing size: the stock the form was opened with. Only the difference is applied, so units sold meanwhile are not lost',
    example: 142,
  }),
  lowStockThreshold: Units.default(20),
  isDefault: z.boolean(),
};

const SizeBody = z
  .object(sizeFields)
  .refine((s) => s.compareAtPrice === null || s.compareAtPrice > s.price, {
    error: 'must be higher than the price',
    path: ['compareAtPrice'],
  })
  .refine((s) => s.id === null || s.stockBefore !== undefined, {
    error: 'is needed for an existing size',
    path: ['stockBefore'],
  });
export type SizeInput = z.output<typeof SizeBody>;

const Slug = oneLine(200).regex(SLUG_PATTERN, {
  error: 'use lower-case letters, digits and hyphens, e.g. chili-powder',
});

export const productFields = {
  nameBn: oneLine(200).min(1).meta({ example: 'মরিচ গুঁড়া' }),
  nameEn: oneLine(200).meta({ description: 'May be empty in a draft', example: 'Chili Powder' }),
  shortDescriptionBn: maybe(500),
  shortDescriptionEn: maybe(500),
  descriptionBn: RichText,
  descriptionEn: RichText,
  usageBn: RichText,
  usageEn: RichText,
  categoryId: Id,
  brandId: Id.nullable(),
  tags: z
    .array(z.string().max(1300))
    .max(20)
    .transform(tidyTags)
    .pipe(z.array(z.string().max(60)).max(20)),
  status: z.enum(['DRAFT', 'PUBLISHED']),
  showOnHomepage: z.boolean(),
  allowPreorder: z.boolean(),
  badges: z.object({
    newArrival: z.boolean(),
    bestSeller: z.boolean(),
    hotDeal: z.boolean(),
    pureNatural: z.boolean(),
  }),
  metaTitle: maybe(200),
  metaDescription: maybe(500),
  images: z
    .array(
      UploadPathSchema.refine((p) => p.startsWith('products/'), {
        error: 'upload the image with folder=products',
      }),
    )
    .max(10)
    .refine((paths) => new Set(paths).size === paths.length, { error: 'an image appears twice' })
    .meta({
      description: '`path`s from POST /uploads/images?folder=products; the first is the main one',
    }),
  sizes: z
    .array(SizeBody)
    .max(20)
    .superRefine((sizes, ctx) => {
      const issue = (path: (string | number)[], message: string) => {
        ctx.addIssue({ code: 'custom', path, message });
      };
      if (sizes.length && sizes.filter((s) => s.isDefault).length !== 1) {
        issue([], 'choose one default size');
      }
      const skus = new Set<string>();
      const ids = new Set<number>();
      for (const [i, s] of sizes.entries()) {
        if (skus.has(s.sku.toLowerCase())) issue([i, 'sku'], 'is used twice in this product');
        if (s.id !== null && ids.has(s.id)) issue([i, 'id'], 'appears twice');
        skus.add(s.sku.toLowerCase());
        if (s.id !== null) ids.add(s.id);
      }
    }),
};

const NO_BADGES = { newArrival: false, bestSeller: false, hotDeal: false, pureNatural: false };

/** A new product: only the Bangla name and the category are needed to save a draft. */
export const CreateProductBody = z.object({
  ...productFields,
  slug: Slug.optional().meta({ description: 'Made from the English name when left out' }),
  nameEn: productFields.nameEn.default(''),
  shortDescriptionBn: productFields.shortDescriptionBn.default(null),
  shortDescriptionEn: productFields.shortDescriptionEn.default(null),
  descriptionBn: productFields.descriptionBn.default(null),
  descriptionEn: productFields.descriptionEn.default(null),
  usageBn: productFields.usageBn.default(null),
  usageEn: productFields.usageEn.default(null),
  brandId: productFields.brandId.default(null),
  tags: productFields.tags.default([]),
  status: productFields.status.default('DRAFT'),
  showOnHomepage: productFields.showOnHomepage.default(false),
  allowPreorder: productFields.allowPreorder.default(false),
  badges: productFields.badges.default(NO_BADGES),
  metaTitle: productFields.metaTitle.default(null),
  metaDescription: productFields.metaDescription.default(null),
  images: productFields.images.default([]),
  sizes: productFields.sizes.default([]),
});

/** Saving the form replaces everything, so every field must be there: nothing is emptied by mistake. */
export const UpdateProductBody = z.object({
  ...productFields,
  slug: Slug,
  updatedAt: z.iso.datetime().meta({
    description: '`updatedAt` of the product the form was opened with. Changed since then → 409',
  }),
});
export type ProductInput = z.output<typeof CreateProductBody>;

const taka = z.number().meta({ description: 'Taka' });
export const ProductFormSchema = z
  .object({
    id: z.number().int(),
    slug: z.string(),
    nameBn: z.string(),
    nameEn: z.string(),
    shortDescriptionBn: z.string().nullable(),
    shortDescriptionEn: z.string().nullable(),
    descriptionBn: z.string().nullable(),
    descriptionEn: z.string().nullable(),
    usageBn: z.string().nullable(),
    usageEn: z.string().nullable(),
    categoryId: z.number().int(),
    brandId: z.number().int().nullable(),
    tags: z.array(z.string()),
    status: z.enum(['DRAFT', 'PUBLISHED']),
    showOnHomepage: z.boolean(),
    allowPreorder: z.boolean(),
    badges: productFields.badges,
    metaTitle: z.string().nullable(),
    metaDescription: z.string().nullable(),
    images: z
      .array(z.object({ path: z.string(), url: z.url() }))
      .meta({ description: 'Send back only the `path`s' }),
    sizes: z.array(
      z.object({
        id: z.number().int(),
        labelBn: z.string(),
        labelEn: z.string(),
        weightGrams: z.number().int().nullable(),
        sku: z.string(),
        price: taka,
        compareAtPrice: taka.nullable(),
        costPrice: taka.nullable(),
        stock: z.number().int().meta({ description: 'Send it back as `stockBefore`' }),
        lowStockThreshold: z.number().int(),
        isDefault: z.boolean(),
      }),
    ),
    missing: z
      .array(z.enum(MISSING))
      .meta({ description: 'What it needs before it can be published' }),
    publishedAt: z.iso.datetime().nullable(),
    updatedAt: z.iso.datetime().meta({ description: 'Send it back when saving' }),
  })
  .meta({ id: 'AdminProduct', description: 'Everything in the product form (PDF 16)' });
export type ProductForm = z.infer<typeof ProductFormSchema>;

export const BrandSchema = z
  .object({ id: z.number().int(), name: z.string().meta({ example: 'AR Mart' }), slug: z.string() })
  .meta({ id: 'Brand' });
export const CreateBrandBody = z.object({ name: oneLine(120).min(1) });
export const TagsQuery = z.object({
  q: oneLine(60).default('').meta({ description: 'Part of the tag; empty = the most used tags' }),
});
