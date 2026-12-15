import { z } from 'zod';

import { STOCK_STATUSES } from '../catalog/product-summary.js';
import { MAX_LINE_QUANTITY } from './pricing.js';

const quantity = z.number().int().min(1).max(MAX_LINE_QUANTITY);

export const AddItemBody = z.object({
  variantId: z
    .number()
    .int()
    .min(1)
    .meta({ description: 'ProductSummary.variant.id or a chip on the product page', example: 2 }),
  quantity: quantity.default(1).meta({ example: 1 }),
});
export const UpdateItemBody = z.object({ quantity: quantity.meta({ example: 2 }) });
export const CouponBody = z.object({
  code: z.string().trim().min(1, 'Enter a coupon code').max(40).meta({ example: 'ARMART10' }),
});
export const ItemIdParams = z.object({ id: z.coerce.number().int().min(1).meta({ example: 1 }) });

export const LINE_ISSUES = ['OUT_OF_STOCK', 'QUANTITY_REDUCED', 'UNAVAILABLE'] as const;
export type LineIssue = (typeof LINE_ISSUES)[number];

const taka = (description: string, example: number) => z.number().meta({ description, example });

export const CartLineSchema = z
  .object({
    id: z.number().int().meta({ description: 'Cart line id (for PATCH / DELETE)', example: 1 }),
    quantity: z.number().int().meta({ example: 2 }),
    maxQuantity: z.number().int().meta({
      description: 'Highest the quantity stepper may go (0 = cannot be bought now)',
      example: 45,
    }),
    product: z.object({
      id: z.number().int(),
      slug: z.string().meta({ example: 'chili-powder' }),
      nameBn: z.string().meta({ example: 'মরিচ গুঁড়া' }),
      nameEn: z.string().meta({ example: 'Chili Powder' }),
      imageUrl: z.url().nullable(),
    }),
    variant: z.object({
      id: z.number().int(),
      sku: z.string().meta({ example: 'AM-SP-001' }),
      labelBn: z.string().meta({ example: '২৫০ গ্রাম' }),
      labelEn: z.string().meta({ example: '250g' }),
    }),
    unitPrice: taka('Taka, what one costs now (the flash-sale price during a sale)', 180),
    compareAtPrice: z
      .number()
      .nullable()
      .meta({ description: 'Taka, struck through', example: 210 }),
    lineTotal: taka('Taka, unitPrice × quantity', 360),
    onFlashSale: z.boolean(),
    isPreorder: z
      .boolean()
      .meta({ description: 'More than the stock is ordered on a pre-order product' }),
    stockStatus: z.enum(STOCK_STATUSES),
    stockLeft: z
      .number()
      .int()
      .nullable()
      .meta({ description: 'Set when stock is low: "Only 5 left" (PDF 32)', example: null }),
    issue: z
      .enum(LINE_ISSUES)
      .nullable()
      .meta({
        description:
          'OUT_OF_STOCK / UNAVAILABLE (unpublished): not counted in the totals, remove before checkout. ' +
          'QUANTITY_REDUCED: the quantity was lowered to what is left (shown once)',
      }),
  })
  .meta({ id: 'CartLine' });

export const CartSummarySchema = z
  .object({
    subtotal: taka('Taka', 820),
    discount: taka('Taka (coupon, Phase 3B)', 0),
    deliveryCharge: z
      .number()
      .nullable()
      .meta({ description: 'null on the cart page: "calculated at checkout"', example: null }),
    total: taka('Taka: subtotal − discount + delivery', 820),
    freeDelivery: z
      .object({
        threshold: taka('Taka', 1000),
        remaining: taka('Taka: "৳180 more for free delivery"', 180),
        progressPercent: z.number().int().meta({ example: 82 }),
        reached: z.boolean(),
      })
      .nullable(),
    minimumOrder: z.object({
      amount: taka('Taka', 200),
      met: z.boolean(),
      remaining: taka('Taka', 0),
    }),
    canCheckout: z.boolean().meta({ description: 'Items, no blocking issues, minimum order met' }),
  })
  .meta({ id: 'CartSummary' });

export const CartSchema = z
  .object({
    items: z.array(CartLineSchema),
    itemCount: z
      .number()
      .int()
      .meta({ description: 'Lines, for the header badge (PDF 04: 3)', example: 3 }),
    summary: CartSummarySchema,
    coupon: z
      .object({
        code: z.string().meta({ example: 'ARMART10' }),
        type: z.enum(['PERCENT', 'FIXED', 'FREE_DELIVERY']),
        value: z
          .number()
          .meta({ description: 'PERCENT: percent; FIXED: Taka; FREE_DELIVERY: 0', example: 10 }),
        labelEn: z.string().meta({ example: '10% off' }),
        labelBn: z.string().meta({ example: '১০% ছাড়' }),
        discount: z.number().meta({ description: 'Taka', example: 82 }),
        freeDelivery: z.boolean(),
      })
      .nullable()
      .meta({ description: 'The applied coupon: "ARMART10 applied — 10% off" (PDF 05)' }),
    couponRemoved: z
      .object({
        code: z.string().meta({ example: 'ARMART10' }),
        reason: z.string().meta({ example: 'Add ৳80 more to use this code' }),
      })
      .nullable()
      .meta({
        description:
          'The applied coupon stopped working (cart changed, expired …) and was taken off: show once',
      }),
  })
  .meta({ id: 'Cart', description: 'The cart (PDF 04, 31). Prices in Taka, always recalculated.' });
export type CartDto = z.infer<typeof CartSchema>;
export type CartLineDto = z.infer<typeof CartLineSchema>;
