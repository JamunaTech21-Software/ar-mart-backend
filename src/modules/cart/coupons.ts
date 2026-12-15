import type { CouponRow } from './cart.repository.js';
import type { CouponRule } from './pricing.js';

/** Message for codes that are unknown, switched off, not started, expired or used up (PDF 32). */
export const COUPON_NOT_VALID = 'This coupon code is not valid or has expired';
export const COUPON_USED_BY_PHONE = 'You have already used this coupon code';

/** Why the coupon can't be used at all right now (independent of the cart), or null. */
export function couponStatusProblem(c: CouponRow, now: Date): string | null {
  if (!c.isActive) return COUPON_NOT_VALID;
  if (c.startsAt && c.startsAt > now) return COUPON_NOT_VALID;
  if (c.endsAt && c.endsAt <= now) return COUPON_NOT_VALID;
  if (c.usageLimit !== null && c.usedCount >= c.usageLimit)
    return 'This coupon code has been fully used';
  return null;
}

export function toCouponRule(c: CouponRow, categorySubtree: ReadonlySet<number>): CouponRule {
  return {
    code: c.code,
    type: c.type,
    value: c.value,
    minOrder: c.minOrder,
    scope: c.scope,
    categoryIds: categorySubtree,
    productIds: new Set(c.products.map((p) => p.productId)),
  };
}

/** "10% off" / "৳50 off" / "Free delivery", for the applied-coupon line (PDF 05). */
export function couponLabel(c: Pick<CouponRow, 'type' | 'value'>): { en: string; bn: string } {
  const bnDigits = (s: string) => s.replace(/\d/g, (d) => '০১২৩৪৫৬৭৮৯'[Number(d)] ?? d);
  if (c.type === 'PERCENT')
    return { en: `${String(c.value)}% off`, bn: `${bnDigits(String(c.value))}% ছাড়` };
  if (c.type === 'FIXED') {
    const taka = String(c.value / 100);
    return { en: `৳${taka} off`, bn: `৳${bnDigits(taka)} ছাড়` };
  }
  return { en: 'Free delivery', bn: 'ফ্রি ডেলিভারি' };
}
