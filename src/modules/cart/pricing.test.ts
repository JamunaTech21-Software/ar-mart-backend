import { describe, expect, it } from 'vitest';

import { type CouponRule, type PriceLine, priceCart, priceVariant } from './pricing.js';

const v = (o: Partial<Parameters<typeof priceVariant>[0]> = {}) =>
  priceVariant({
    price: 18000,
    compareAtPrice: 21000,
    stock: 50,
    allowPreorder: false,
    sale: null,
    ...o,
  });
const SETTINGS = { freeDeliveryOver: 100_000, minimumOrder: 20_000 };
const line = (unitPrice: number, quantity: number, o: Partial<PriceLine> = {}): PriceLine => ({
  productId: 1,
  categoryIds: [10],
  unitPrice,
  quantity,
  ...o,
});
const coupon = (o: Partial<CouponRule>): CouponRule => ({
  code: 'X',
  type: 'PERCENT',
  value: 10,
  minOrder: 0,
  scope: 'ALL',
  categoryIds: new Set(),
  productIds: new Set(),
  ...o,
});

describe('priceVariant', () => {
  it('normal price: compare-at struck through; max = stock (at most 99)', () => {
    expect(v()).toEqual({
      unitPrice: 18000,
      compareAtPrice: 21000,
      onFlashSale: false,
      maxQuantity: 50,
    });
    expect(v({ stock: 500 }).maxQuantity).toBe(99);
    expect(v({ stock: 0 }).maxQuantity).toBe(0);
    expect(v({ stock: -3 }).maxQuantity).toBe(0);
  });

  it('pre-order products can be bought beyond stock', () => {
    expect(v({ stock: 0, allowPreorder: true }).maxQuantity).toBe(99);
  });

  it('flash sale: sale price, normal price struck through, capped by the sale quantity left', () => {
    const p = v({ sale: { salePrice: 15000, quantityLimit: 100, soldCount: 97 } });
    expect(p).toEqual({
      unitPrice: 15000,
      compareAtPrice: 18000,
      onFlashSale: true,
      maxQuantity: 3,
    });
  });

  it('a sold-out sale (or one not cheaper) is ignored', () => {
    expect(v({ sale: { salePrice: 15000, quantityLimit: 100, soldCount: 100 } })).toMatchObject({
      unitPrice: 18000,
      onFlashSale: false,
      maxQuantity: 50,
    });
    expect(v({ sale: { salePrice: 19000, quantityLimit: 100, soldCount: 0 } }).onFlashSale).toBe(
      false,
    );
  });
});

describe('priceCart', () => {
  it('PDF 04 example: ৳820 → ৳180 more for free delivery; delivery unknown on the cart page', () => {
    const s = priceCart({
      lines: [line(18000, 2), line(14000, 1), line(32000, 1)],
      settings: SETTINGS,
      zoneCharge: null,
    });
    expect(s).toMatchObject({
      subtotal: 82_000,
      discount: 0,
      deliveryCharge: null,
      total: 82_000,
      freeDelivery: { threshold: 100_000, remaining: 18_000, progressPercent: 82, reached: false },
      minimumOrder: { amount: 20_000, met: true, remaining: 0 },
      coupon: null,
    });
  });

  it('delivery charge from the zone; free at the threshold; minimum order', () => {
    expect(
      priceCart({ lines: [line(82_000, 1)], settings: SETTINGS, zoneCharge: 6000 }),
    ).toMatchObject({ deliveryCharge: 6000, total: 88_000 });
    expect(
      priceCart({ lines: [line(100_000, 1)], settings: SETTINGS, zoneCharge: 6000 }),
    ).toMatchObject({
      deliveryCharge: 0,
      total: 100_000,
      freeDelivery: { remaining: 0, progressPercent: 100, reached: true },
    });
    expect(
      priceCart({ lines: [line(15_000, 1)], settings: SETTINGS, zoneCharge: 6000 }).minimumOrder,
    ).toEqual({ amount: 20_000, met: false, remaining: 5_000 });
    expect(
      priceCart({
        lines: [],
        settings: { freeDeliveryOver: null, minimumOrder: 0 },
        zoneCharge: null,
      }).freeDelivery,
    ).toBeNull();
  });

  it('PDF 05 example: ARMART10 on ৳820 → −৳82, Inside Dhaka ৳60 → ৳798', () => {
    const s = priceCart({
      lines: [line(82_000, 1)],
      settings: SETTINGS,
      zoneCharge: 6000,
      coupon: coupon({ code: 'ARMART10', minOrder: 50_000 }),
    });
    expect(s).toMatchObject({
      subtotal: 82_000,
      discount: 8_200,
      deliveryCharge: 6000,
      total: 79_800,
    });
    expect(s.coupon).toEqual({
      code: 'ARMART10',
      discount: 8_200,
      freeDelivery: false,
      problem: null,
    });
  });

  it('fixed coupon never exceeds the lines it applies to; percent rounds to whole Taka', () => {
    expect(
      priceCart({
        lines: [line(3_000, 1)],
        settings: { freeDeliveryOver: null, minimumOrder: 0 },
        zoneCharge: 0,
        coupon: coupon({ type: 'FIXED', value: 5_000 }),
      }).discount,
    ).toBe(3_000);
    expect(
      priceCart({
        lines: [line(59_800, 1)],
        settings: SETTINGS,
        zoneCharge: null,
        coupon: coupon({ value: 15 }),
      }).discount,
    ).toBe(9_000);
  });

  it('free-delivery coupon zeroes the delivery charge', () => {
    const s = priceCart({
      lines: [line(60_000, 1)],
      settings: SETTINGS,
      zoneCharge: 12_000,
      coupon: coupon({ type: 'FREE_DELIVERY', value: 0 }),
    });
    expect(s).toMatchObject({
      discount: 0,
      deliveryCharge: 0,
      total: 60_000,
      coupon: { freeDelivery: true, problem: null },
    });
  });

  it('coupon below its minimum order or out of scope gives nothing and says why', () => {
    const low = priceCart({
      lines: [line(42_000, 1)],
      settings: SETTINGS,
      zoneCharge: 6000,
      coupon: coupon({ minOrder: 50_000 }),
    });
    expect(low).toMatchObject({
      discount: 0,
      total: 48_000,
      coupon: { problem: 'Add ৳80 more to use this code' },
    });
    const scoped = coupon({ scope: 'CATEGORIES', categoryIds: new Set([99]) });
    expect(
      priceCart({ lines: [line(42_000, 1)], settings: SETTINGS, zoneCharge: null, coupon: scoped })
        .coupon?.problem,
    ).toBe('This code does not apply to the items in your cart');
    const lowFree = priceCart({
      lines: [line(42_000, 1)],
      settings: SETTINGS,
      zoneCharge: 6000,
      coupon: coupon({ type: 'FREE_DELIVERY', value: 0, minOrder: 50_000 }),
    });
    expect(lowFree).toMatchObject({ deliveryCharge: 6000, coupon: { freeDelivery: false } });
  });

  it('percent discounts are whole Taka (10% of ৳598 → ৳60, of ৳594 → ৳59)', () => {
    const pct = (sub: number) =>
      priceCart({
        lines: [line(sub, 1)],
        settings: SETTINGS,
        zoneCharge: null,
        coupon: coupon({ value: 10 }),
      }).discount;
    expect([pct(59_800), pct(59_400), pct(82_000)]).toEqual([6_000, 5_900, 8_200]);
  });

  it('scoped coupons discount only their lines (category or product)', () => {
    const lines = [
      line(10_000, 2, { productId: 1, categoryIds: [10, 1] }),
      line(30_000, 1, { productId: 2, categoryIds: [20] }),
    ];
    expect(
      priceCart({
        lines,
        settings: SETTINGS,
        zoneCharge: null,
        coupon: coupon({ scope: 'CATEGORIES', categoryIds: new Set([1]) }),
      }).discount,
    ).toBe(2_000);
    expect(
      priceCart({
        lines,
        settings: SETTINGS,
        zoneCharge: null,
        coupon: coupon({ scope: 'PRODUCTS', productIds: new Set([2]) }),
      }).discount,
    ).toBe(3_000);
  });
});
