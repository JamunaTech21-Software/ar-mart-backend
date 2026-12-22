import { z } from 'zod';

import { PaginationMetaSchema } from '../../docs/registry.js';

/** Coupons & offers of the admin (PDF 19, plan.md P8-BE-04 and 05). Money in Taka. */

export const OFFERS_PAGE_SIZE = 20;
export const MAX_SALE_ITEMS = 50;
export const MAX_PERCENT = 90;

export const OFFER_TABS = ['all', 'active', 'scheduled', 'expired'] as const;
export type OfferTab = (typeof OFFER_TABS)[number];
export const OFFER_STATUSES = ['ACTIVE', 'SCHEDULED', 'EXPIRED', 'USED_UP', 'OFF'] as const;
export type OfferStatus = (typeof OFFER_STATUSES)[number];

/** The tab each status is in; OFF is only under "All". */
export const TAB_OF: Record<OfferStatus, OfferTab | null> = {
  ACTIVE: 'active',
  SCHEDULED: 'scheduled',
  EXPIRED: 'expired',
  USED_UP: 'expired',
  OFF: null,
};

/** Switched off, not started, ended, all used, or running. */
export function offerStatus(
  o: {
    isActive: boolean;
    startsAt: Date | null;
    endsAt: Date | null;
    used: number;
    limit: number | null;
  },
  now: Date,
): OfferStatus {
  if (!o.isActive) return 'OFF';
  if (o.endsAt && o.endsAt <= now) return 'EXPIRED';
  if (o.limit !== null && o.used >= o.limit) return 'USED_UP';
  if (o.startsAt && o.startsAt > now) return 'SCHEDULED';
  return 'ACTIVE';
}

export const OffersQuery = z.object({
  tab: z.enum(OFFER_TABS).default('all'),
  page: z.coerce.number().int().min(1).max(10_000).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(OFFERS_PAGE_SIZE),
});
export const OfferIdParams = z.object({ id: z.coerce.number().int().positive() });

const Moment = z.iso
  .datetime({ offset: true, error: 'Use a date and time, e.g. 2026-12-15T00:00:00+06:00' })
  .transform((v) => new Date(v));
const Taka = z.number().min(0).max(1_000_000).multipleOf(0.01, 'At most 2 decimals');

const CouponFields = z.object({
  code: z
    .string()
    .trim()
    .toUpperCase()
    .regex(/^[A-Z0-9][A-Z0-9_-]{2,39}$/, 'Use 3 to 40 letters, digits, - or _')
    .meta({ example: 'WINTER50' }),
  type: z.enum(['PERCENT', 'FIXED', 'FREE_DELIVERY']),
  amount: z.number().min(0).max(1_000_000).meta({
    description: 'PERCENT: 1–90 (whole number); FIXED: Taka; FREE_DELIVERY: ignored',
    example: 50,
  }),
  minOrder: Taka.meta({ description: 'Subtotal in Taka; 0 = none', example: 600 }),
  startsAt: Moment.nullable().meta({ description: 'null = from now' }),
  endsAt: Moment.nullable().meta({ description: 'null = no end ("Always")' }),
  usageLimit: z.number().int().min(1).max(10_000_000).nullable().meta({
    description: 'Uses in total; null = no limit. Each phone number can use a coupon once',
    example: 500,
  }),
  scope: z.enum(['ALL', 'CATEGORIES', 'PRODUCTS']).meta({ description: '"Applies to"' }),
  categoryIds: z.array(z.number().int().positive()).max(100).meta({
    description: 'For CATEGORIES; their subcategories count too',
  }),
  productIds: z.array(z.number().int().positive()).max(200).meta({ description: 'For PRODUCTS' }),
  isActive: z.boolean().meta({ description: 'false: switched off (coupons are never deleted)' }),
});
export type CouponInput = z.output<typeof CouponFields>;

/** Checks of the whole coupon, after a PATCH is merged with what is saved. */
export function couponProblems(c: CouponInput): { path: string; message: string }[] {
  const out: { path: string; message: string }[] = [];
  if (
    c.type === 'PERCENT' &&
    (!Number.isInteger(c.amount) || c.amount < 1 || c.amount > MAX_PERCENT)
  )
    out.push({ path: 'amount', message: `Use a whole percent from 1 to ${String(MAX_PERCENT)}` });
  if (c.type === 'FIXED' && (c.amount <= 0 || Math.round(c.amount * 100) !== c.amount * 100))
    out.push({ path: 'amount', message: 'Enter the amount in Taka, more than 0' });
  if (c.startsAt && c.endsAt && c.endsAt <= c.startsAt)
    out.push({ path: 'endsAt', message: 'The end is before the start' });
  if (c.scope === 'CATEGORIES' && c.categoryIds.length === 0)
    out.push({ path: 'categoryIds', message: 'Choose at least one category' });
  if (c.scope === 'PRODUCTS' && c.productIds.length === 0)
    out.push({ path: 'productIds', message: 'Choose at least one product' });
  return out;
}

export const CreateCouponBody = CouponFields.extend({
  minOrder: CouponFields.shape.minOrder.default(0),
  startsAt: CouponFields.shape.startsAt.default(null),
  endsAt: CouponFields.shape.endsAt.default(null),
  usageLimit: CouponFields.shape.usageLimit.default(null),
  scope: CouponFields.shape.scope.default('ALL'),
  categoryIds: CouponFields.shape.categoryIds.default([]),
  productIds: CouponFields.shape.productIds.default([]),
  isActive: CouponFields.shape.isActive.default(true),
  amount: CouponFields.shape.amount.default(0),
});
export const UpdateCouponBody = CouponFields.partial().refine((b) => Object.keys(b).length > 0, {
  error: 'Send at least one field',
});

const SaleItemInput = z.object({
  variantId: z.number().int().positive(),
  salePrice: Taka.refine((v) => v > 0, 'Enter the sale price').meta({ example: 165 }),
  units: z
    .number()
    .int()
    .min(1)
    .max(100_000)
    .meta({ description: 'Units at this price', example: 50 }),
});
const FlashSaleFields = z.object({
  titleBn: z.string().trim().max(120).nullable(),
  titleEn: z.string().trim().max(120).nullable().meta({ example: 'FLASH15' }),
  startsAt: Moment,
  endsAt: Moment,
  isActive: z.boolean(),
  items: z
    .array(SaleItemInput)
    .min(1, 'Add at least one size')
    .max(MAX_SALE_ITEMS)
    .refine(
      (items) => new Set(items.map((i) => i.variantId)).size === items.length,
      'A size is in the list twice',
    )
    .meta({ description: 'The whole list: sizes left out are removed (only if none was sold)' }),
});
export type FlashSaleInput = z.output<typeof FlashSaleFields>;
export const CreateFlashSaleBody = FlashSaleFields.extend({
  titleBn: FlashSaleFields.shape.titleBn.default(null),
  titleEn: FlashSaleFields.shape.titleEn.default(null),
  isActive: FlashSaleFields.shape.isActive.default(true),
});
export const UpdateFlashSaleBody = FlashSaleFields.partial().refine(
  (b) => Object.keys(b).length > 0,
  { error: 'Send at least one field' },
);

const Named = z.object({ id: z.number().int(), nameBn: z.string(), nameEn: z.string() });

export const OfferRowSchema = z
  .object({
    kind: z.enum(['COUPON', 'FLASH_SALE']),
    id: z.number().int().meta({ description: 'Coupon id or flash sale id (see `kind`)' }),
    code: z
      .string()
      .meta({ description: 'Coupon code, or the flash sale title', example: 'ARMART10' }),
    type: z.enum(['PERCENT', 'FIXED', 'FREE_DELIVERY', 'FLASH_SALE']),
    amount: z.number().meta({
      description:
        'PERCENT and FLASH_SALE (the largest cut): percent; FIXED: Taka; FREE_DELIVERY: 0',
      example: 10,
    }),
    minOrder: z.number().nullable().meta({ description: 'Taka; null for flash sales' }),
    used: z.number().int().meta({ description: 'Coupon uses, or flash sale units sold' }),
    limit: z.number().int().nullable().meta({ description: 'null = no limit (∞)' }),
    startsAt: z.iso.datetime().nullable(),
    endsAt: z.iso.datetime().nullable(),
    status: z.enum(OFFER_STATUSES),
  })
  .meta({ id: 'AdminOfferRow' });
export type OfferRow = z.infer<typeof OfferRowSchema>;

export const OffersMetaSchema = PaginationMetaSchema.extend({
  tabs: z.object({
    all: z.number(),
    active: z.number(),
    scheduled: z.number(),
    expired: z.number(),
  }),
});

export const CouponSchema = z
  .object({
    id: z.number().int(),
    code: z.string(),
    type: z.enum(['PERCENT', 'FIXED', 'FREE_DELIVERY']),
    amount: z.number(),
    minOrder: z.number(),
    startsAt: z.iso.datetime().nullable(),
    endsAt: z.iso.datetime().nullable(),
    usageLimit: z.number().int().nullable(),
    usedCount: z.number().int(),
    scope: z.enum(['ALL', 'CATEGORIES', 'PRODUCTS']),
    categories: z.array(Named),
    products: z.array(Named),
    isActive: z.boolean(),
    status: z.enum(OFFER_STATUSES),
    locked: z.boolean().meta({ description: 'Used already: code and type cannot change' }),
  })
  .meta({ id: 'AdminCoupon' });

export const FlashSaleSchema = z
  .object({
    id: z.number().int(),
    titleBn: z.string().nullable(),
    titleEn: z.string().nullable(),
    startsAt: z.iso.datetime(),
    endsAt: z.iso.datetime(),
    isActive: z.boolean(),
    status: z.enum(OFFER_STATUSES),
    items: z.array(
      z.object({
        variantId: z.number().int(),
        productId: z.number().int(),
        nameBn: z.string(),
        nameEn: z.string(),
        labelBn: z.string(),
        labelEn: z.string(),
        sku: z.string(),
        price: z.number().meta({ description: 'Normal price, Taka' }),
        salePrice: z.number(),
        units: z.number().int(),
        sold: z.number().int(),
      }),
    ),
  })
  .meta({ id: 'AdminFlashSale' });
