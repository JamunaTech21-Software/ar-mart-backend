/**
 * The one price calculation for the cart, the checkout quote and the order (P3-BE-03).
 * Pure functions on poisha: no database, no clock (the caller passes what is running "now").
 */

export const MAX_LINE_QUANTITY = 99;

/** A variant as the cart sees it (poisha). */
export interface PricedVariantInput {
  price: number;
  compareAtPrice: number | null;
  stock: number;
  allowPreorder: boolean;
  /** Running flash sale for this variant, if any. */
  sale: { salePrice: number; quantityLimit: number; soldCount: number } | null;
}

export interface VariantPrice {
  /** What one unit costs now. */
  unitPrice: number;
  /** Struck-through price: the normal price during a flash sale, else the variant's compare-at price. */
  compareAtPrice: number | null;
  onFlashSale: boolean;
  /** Most that can be in the cart: stock (unless pre-order), the sale quantity left, and 99. */
  maxQuantity: number;
}

/**
 * Flash sale: the sale price applies while units are left in the sale, and then also caps the
 * quantity (so a sale can never sell more than it offers). A sold-out sale is ignored: normal price.
 */
export function priceVariant(v: PricedVariantInput): VariantPrice {
  const stockCap = v.allowPreorder ? MAX_LINE_QUANTITY : Math.max(0, v.stock);
  const saleLeft = v.sale ? v.sale.quantityLimit - v.sale.soldCount : 0;
  const onSale = v.sale !== null && saleLeft > 0 && v.sale.salePrice < v.price;
  return {
    unitPrice: onSale && v.sale ? v.sale.salePrice : v.price,
    compareAtPrice: onSale ? v.price : v.compareAtPrice,
    onFlashSale: onSale,
    maxQuantity: Math.min(MAX_LINE_QUANTITY, stockCap, onSale ? saleLeft : Infinity),
  };
}

/** A cart line ready to be totalled. Lines that can't be bought (issues) are left out by the caller. */
export interface PriceLine {
  productId: number;
  /** The product's category and its parents (for category-scoped coupons). */
  categoryIds: readonly number[];
  unitPrice: number;
  quantity: number;
}

export interface CouponRule {
  code: string;
  type: 'PERCENT' | 'FIXED' | 'FREE_DELIVERY';
  /** PERCENT: 1–100; FIXED: poisha; FREE_DELIVERY: 0. */
  value: number;
  minOrder: number;
  scope: 'ALL' | 'CATEGORIES' | 'PRODUCTS';
  categoryIds: ReadonlySet<number>;
  productIds: ReadonlySet<number>;
}

export interface Settings {
  freeDeliveryOver: number | null;
  minimumOrder: number;
}

export interface PriceSummary {
  subtotal: number;
  discount: number;
  /** null = not known yet (cart page: "calculated at checkout"). */
  deliveryCharge: number | null;
  total: number;
  freeDelivery: {
    threshold: number;
    remaining: number;
    progressPercent: number;
    reached: boolean;
  } | null;
  minimumOrder: { amount: number; met: boolean; remaining: number };
  coupon: {
    code: string;
    discount: number;
    freeDelivery: boolean;
    /** Why it gives nothing right now (e.g. below its minimum order), else null. */
    problem: string | null;
  } | null;
}

const taka = (poisha: number) =>
  `৳${(poisha / 100).toLocaleString('en-US', { maximumFractionDigits: 2 })}`;

function couponApplies(rule: CouponRule, line: PriceLine): boolean {
  if (rule.scope === 'PRODUCTS') return rule.productIds.has(line.productId);
  if (rule.scope === 'CATEGORIES') return line.categoryIds.some((id) => rule.categoryIds.has(id));
  return true;
}

/**
 * Totals. Free delivery and the minimum order use the subtotal before the coupon (PDF 04: ৳820
 * subtotal → "৳180 more for free delivery"). `zoneCharge` is the delivery zone's charge, or null
 * before the address is known.
 */
export function priceCart(input: {
  lines: readonly PriceLine[];
  settings: Settings;
  zoneCharge: number | null;
  coupon?: CouponRule | null;
}): PriceSummary {
  const { lines, settings, zoneCharge } = input;
  const subtotal = lines.reduce((sum, l) => sum + l.unitPrice * l.quantity, 0);

  const threshold = settings.freeDeliveryOver;
  const reached = threshold !== null && subtotal >= threshold;
  const freeDelivery =
    threshold === null
      ? null
      : {
          threshold,
          remaining: Math.max(0, threshold - subtotal),
          progressPercent:
            threshold === 0 ? 100 : Math.min(100, Math.floor((subtotal / threshold) * 100)),
          reached,
        };

  let discount = 0;
  let couponFreeDelivery = false;
  let coupon: PriceSummary['coupon'] = null;
  if (input.coupon) {
    const rule = input.coupon;
    const eligible = lines
      .filter((l) => couponApplies(rule, l))
      .reduce((s, l) => s + l.unitPrice * l.quantity, 0);
    let problem: string | null = null;
    if (subtotal < rule.minOrder)
      problem = `Add ${taka(rule.minOrder - subtotal)} more to use this code`;
    else if (eligible === 0 && rule.type !== 'FREE_DELIVERY')
      problem = 'This code does not apply to the items in your cart';
    // Whole Taka: totals stay payable in cash (a rider can't collect ৳626.10).
    else if (rule.type === 'PERCENT') discount = Math.round((eligible * rule.value) / 10_000) * 100;
    else if (rule.type === 'FIXED') discount = Math.min(rule.value, eligible);
    else couponFreeDelivery = true;
    coupon = {
      code: rule.code,
      discount,
      freeDelivery: couponFreeDelivery && problem === null,
      problem,
    };
  }

  const deliveryCharge =
    zoneCharge === null ? null : reached || couponFreeDelivery ? 0 : zoneCharge;
  const minimumRemaining = Math.max(0, settings.minimumOrder - subtotal);
  return {
    subtotal,
    discount,
    deliveryCharge,
    total: subtotal - discount + (deliveryCharge ?? 0),
    freeDelivery,
    minimumOrder: {
      amount: settings.minimumOrder,
      met: minimumRemaining === 0,
      remaining: minimumRemaining,
    },
    coupon,
  };
}
