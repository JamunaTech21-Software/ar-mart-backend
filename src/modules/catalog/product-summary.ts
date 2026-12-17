import { z } from 'zod';

import type { Prisma } from '../../generated/prisma/client.js';
import { discountPercent, toTaka } from '../../lib/money.js';
import { publicUrlFor } from '../uploads/storage.service.js';
import { FlashSalePriceSchema, flashSalePrice, runningSaleItems } from './flash-sale.js';

/**
 * ProductSummary: what a product card shows (PDF 27) — used unchanged by the home page, product
 * lists, search and related products. Later stories may ADD fields, never rename or remove them.
 */

export const STOCK_STATUSES = ['IN_STOCK', 'LOW_STOCK', 'OUT_OF_STOCK'] as const;
export type StockStatus = (typeof STOCK_STATUSES)[number];

export function stockStatus(stock: number, lowStockThreshold: number): StockStatus {
  if (stock <= 0) return 'OUT_OF_STOCK';
  return stock <= lowStockThreshold ? 'LOW_STOCK' : 'IN_STOCK';
}

export const ProductSummarySchema = z
  .object({
    id: z.number().int(),
    slug: z.string().meta({ example: 'chili-powder' }),
    nameBn: z.string().meta({ example: 'মরিচ গুঁড়া' }),
    nameEn: z.string().meta({ example: 'Chili Powder' }),
    imageUrl: z
      .url()
      .nullable()
      .meta({ example: 'http://localhost:4100/uploads/products/sample/chili-powder.jpg' }),
    variant: z
      .object({
        id: z.number().int().meta({ description: 'Variant to add to the cart', example: 2 }),
        sku: z.string().meta({ example: 'AM-SP-001' }),
        labelBn: z.string().meta({ example: '২৫০ গ্রাম' }),
        labelEn: z.string().meta({ example: '250g' }),
        price: z.number().meta({ description: 'Taka', example: 180 }),
        compareAtPrice: z
          .number()
          .nullable()
          .meta({ description: 'Old price in Taka, shown struck through', example: 210 }),
        flashSale: FlashSalePriceSchema,
      })
      .meta({ description: 'The variant shown on the card (the default one, or the one on sale)' }),
    discountPercent: z
      .number()
      .int()
      .nullable()
      .meta({ description: 'For the -14% badge', example: 14 }),
    stockStatus: z.enum(STOCK_STATUSES),
    allowPreorder: z.boolean(),
    badges: z.object({
      newArrival: z.boolean(),
      bestSeller: z.boolean(),
      hotDeal: z.boolean(),
      pureNatural: z.boolean(),
    }),
    rating: z.object({
      average: z.number().meta({ example: 4.8 }),
      count: z.number().int().meta({ example: 128 }),
    }),
    soldCount: z.number().int().meta({ example: 1240 }),
  })
  .meta({
    id: 'ProductSummary',
    description: 'A product as shown on a product card (PDF 27). Prices in Taka.',
  });

export type ProductSummary = z.infer<typeof ProductSummarySchema>;

export const variantSelect = (now: Date) =>
  ({
    id: true,
    sku: true,
    labelBn: true,
    labelEn: true,
    price: true,
    compareAtPrice: true,
    stock: true,
    lowStockThreshold: true,
    flashSaleItems: runningSaleItems(now),
  }) satisfies Prisma.ProductVariantSelect;

/** Prisma select for everything a summary needs; `now` decides which flash sale is running. */
export const productSummarySelect = (now: Date) =>
  ({
    id: true,
    slug: true,
    nameBn: true,
    nameEn: true,
    allowPreorder: true,
    isNewArrival: true,
    isBestSeller: true,
    isHotDeal: true,
    isPureNatural: true,
    ratingAverage: true,
    reviewCount: true,
    soldCount: true,
    defaultVariant: { select: variantSelect(now) },
    images: { select: { path: true }, orderBy: [{ sortOrder: 'asc' }, { id: 'asc' }], take: 1 },
  }) satisfies Prisma.ProductSelect;

export type ProductSummaryRow = Prisma.ProductGetPayload<{
  select: ReturnType<typeof productSummarySelect>;
}>;
type VariantRow = Prisma.ProductVariantGetPayload<{ select: ReturnType<typeof variantSelect> }>;

/** Only published products that have a default variant can be shown on cards. */
export const SHOWABLE_PRODUCT = {
  status: 'PUBLISHED',
  defaultVariantId: { not: null },
} as const satisfies Prisma.ProductWhereInput;

/** Builds the card data; `variant` overrides the default variant (e.g. the one in a flash sale). */
export function toProductSummary(
  row: ProductSummaryRow,
  variant: VariantRow | null = row.defaultVariant,
): ProductSummary | null {
  if (!variant) return null;
  const image = row.images[0];
  return {
    id: row.id,
    slug: row.slug,
    nameBn: row.nameBn,
    nameEn: row.nameEn,
    imageUrl: image ? publicUrlFor(image.path) : null,
    variant: {
      id: variant.id,
      sku: variant.sku,
      labelBn: variant.labelBn,
      labelEn: variant.labelEn,
      price: toTaka(variant.price),
      compareAtPrice: variant.compareAtPrice === null ? null : toTaka(variant.compareAtPrice),
      flashSale: flashSalePrice(variant.price, variant.flashSaleItems),
    },
    discountPercent: discountPercent(variant.price, variant.compareAtPrice),
    stockStatus: stockStatus(variant.stock, variant.lowStockThreshold),
    allowPreorder: row.allowPreorder,
    badges: {
      newArrival: row.isNewArrival,
      bestSeller: row.isBestSeller,
      hotDeal: row.isHotDeal,
      pureNatural: row.isPureNatural,
    },
    rating: { average: Math.round(Number(row.ratingAverage) * 10) / 10, count: row.reviewCount },
    soldCount: row.soldCount,
  };
}
