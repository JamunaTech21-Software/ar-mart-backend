import { z } from 'zod';

import { CategoryCrumbSchema } from './categories.schemas.js';
import { ProductSummarySchema, STOCK_STATUSES } from './product-summary.js';

export const ProductSlugParamsSchema = z.object({
  slug: z
    .string()
    .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/, { error: 'Invalid product slug' })
    .max(220)
    .meta({ example: 'chili-powder' }),
});

export const VariantDetailSchema = z
  .object({
    id: z.number().int().meta({ description: 'Send this to the cart', example: 2 }),
    sku: z.string().meta({ example: 'AM-SP-001' }),
    labelBn: z.string().meta({ example: '২৫০ গ্রাম' }),
    labelEn: z.string().meta({ example: '250g' }),
    weightGrams: z.number().int().nullable().meta({ example: 250 }),
    price: z.number().meta({ description: 'Taka', example: 180 }),
    compareAtPrice: z
      .number()
      .nullable()
      .meta({ description: 'Taka, struck through', example: 210 }),
    discountPercent: z.number().int().nullable().meta({ description: '"14% off"', example: 14 }),
    stockStatus: z.enum(STOCK_STATUSES),
    flashSale: z
      .object({
        salePrice: z.number().meta({ description: 'Taka', example: 165 }),
        discountPercent: z
          .number()
          .int()
          .nullable()
          .meta({ description: 'Against `price`', example: 8 }),
        endsAt: z.iso.datetime(),
        soldPercent: z.number().int().meta({ example: 65 }),
      })
      .nullable()
      .meta({
        description:
          'Set while this variant is in a running flash sale (the price on the home page flash sale)',
      }),
  })
  .meta({
    id: 'VariantDetail',
    description: 'One weight chip (PDF 03): selecting it changes price and stock',
  });

export const RatingSummarySchema = z
  .object({
    average: z.number().meta({ example: 4.7 }),
    count: z.number().int().meta({ example: 128 }),
    breakdown: z
      .array(
        z.object({
          stars: z.number().int().min(1).max(5),
          count: z.number().int(),
          percent: z.number().int(),
        }),
      )
      .meta({ description: '5★ down to 1★, always 5 rows (PDF 03 rating box)' }),
  })
  .meta({ id: 'RatingSummary' });

export const ProductDetailSchema = z
  .object({
    id: z.number().int(),
    slug: z.string().meta({ example: 'chili-powder' }),
    nameBn: z.string().meta({ example: 'মরিচ গুঁড়া' }),
    nameEn: z.string().meta({ example: 'Chili Powder' }),
    shortDescriptionBn: z.string().nullable(),
    shortDescriptionEn: z.string().nullable(),
    descriptionBn: z.string().nullable().meta({ description: '"Description" tab. Sanitised HTML' }),
    descriptionEn: z.string().nullable().meta({ description: '"Description" tab. Sanitised HTML' }),
    usageBn: z.string().nullable().meta({ description: '"Usage & storage" tab. Sanitised HTML' }),
    usageEn: z.string().nullable().meta({ description: '"Usage & storage" tab. Sanitised HTML' }),
    category: CategoryCrumbSchema,
    breadcrumb: z
      .array(CategoryCrumbSchema)
      .meta({ description: 'Top-level category down to the product’s category' }),
    brand: z.object({ name: z.string(), slug: z.string() }).nullable(),
    images: z
      .array(z.url())
      .meta({ description: 'Gallery, in order; the first is the main image' }),
    badges: z.object({
      newArrival: z.boolean(),
      bestSeller: z.boolean(),
      hotDeal: z.boolean(),
      pureNatural: z.boolean(),
    }),
    allowPreorder: z.boolean(),
    defaultVariantId: z
      .number()
      .int()
      .meta({ description: 'The chip selected when the page opens' }),
    variants: z.array(VariantDetailSchema),
    rating: RatingSummarySchema,
    soldCount: z.number().int().meta({ example: 1240 }),
    seo: z.object({
      metaTitle: z.string().nullable().meta({ description: 'null → use the product name' }),
      metaDescription: z
        .string()
        .nullable()
        .meta({ description: 'null → use the short description' }),
    }),
    related: z
      .array(ProductSummarySchema)
      .meta({ description: '"Related products": up to 4, same category first' }),
    updatedAt: z.iso.datetime(),
  })
  .meta({ id: 'ProductDetail', description: 'Product page (PDF 03). Prices in Taka.' });

export type ProductDetail = z.infer<typeof ProductDetailSchema>;

export const ReviewSchema = z
  .object({
    id: z.number().int(),
    rating: z.number().int().min(1).max(5),
    body: z.string().nullable(),
    authorName: z.string(),
    createdAt: z.iso.datetime(),
  })
  .meta({ id: 'Review' });

export const ReviewsQuerySchema = z.object({
  page: z.coerce.number().int().min(1).max(1000).default(1),
  limit: z.coerce.number().int().min(1).max(50).default(10),
});
