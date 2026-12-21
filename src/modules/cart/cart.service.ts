import type { Request, Response } from 'express';

import { config } from '../../config/env.js';
import type { PrismaClient } from '../../generated/prisma/client.js';
import { readCookie } from '../../lib/http/cookies.js';
import { AppError, ErrorCode, notFound } from '../../lib/http/errors.js';
import { logger } from '../../lib/logger.js';
import { toTaka } from '../../lib/money.js';
import { keyedHash, randomToken } from '../../lib/secure-token.js';
import { stockStatus } from '../catalog/product-summary.js';
import { publicUrlFor } from '../uploads/storage.service.js';
import {
  type CartItemRow,
  cartRepository as repo,
  type CartRef,
  type CartVariantRow,
  type CouponRow,
} from './cart.repository.js';
import type { CartDto, CartLineDto, LineIssue } from './cart.schemas.js';
import {
  COUPON_NOT_VALID,
  COUPON_USED_BY_PHONE,
  couponLabel,
  couponStatusProblem,
  toCouponRule,
} from './coupons.js';
import {
  type CouponRule,
  MAX_LINE_QUANTITY,
  priceCart,
  type PriceSummary,
  priceVariant,
} from './pricing.js';

export const CART_COOKIE = 'am_cart';
export const MAX_LINES = 50;
const CART_COOKIE_DAYS = 30;
const CART_PATH = '/api/v1';
type Db = PrismaClient;

const hashToken = (token: string) => keyedHash(config.jwt.refreshSecret, `cart:${token}`);
const cookieOptions = () => ({
  httpOnly: true,
  secure: config.cookies.secure,
  sameSite: config.cookies.sameSite,
  path: CART_PATH,
});

function setCartCookie(res: Response, token: string): void {
  res.cookie(CART_COOKIE, token, { ...cookieOptions(), maxAge: CART_COOKIE_DAYS * 86_400_000 });
}

/** The visitor's cart, without creating one. */
export async function findCart(db: Db, req: Request): Promise<CartRef | null> {
  if (req.customerId !== undefined) return repo.findByCustomer(db, req.customerId);
  const token = readCookie(req, CART_COOKIE);
  return token ? repo.findByToken(db, hashToken(token)) : null;
}

/** The visitor's cart, created on first use (guests get the `am_cart` cookie). */
async function ensureCart(db: Db, req: Request, res: Response): Promise<CartRef> {
  const found = await findCart(db, req);
  if (found) {
    const token = req.customerId === undefined ? readCookie(req, CART_COOKIE) : undefined;
    if (token) setCartCookie(res, token); // keep a guest cart alive for another 30 days
    return found;
  }
  if (req.customerId !== undefined) {
    try {
      return await repo.create(db, { customerId: req.customerId });
    } catch (error) {
      // Two first adds at the same moment: the other request created it.
      const again = await repo.findByCustomer(db, req.customerId);
      if (again) return again;
      throw error;
    }
  }
  const token = randomToken();
  const cart = await repo.create(db, { tokenHash: hashToken(token) });
  setCartCookie(res, token);
  return cart;
}

const isShowable = (v: CartVariantRow) =>
  v.product.status === 'PUBLISHED' && v.product.defaultVariantId !== null;

function priceOf(v: CartVariantRow) {
  return priceVariant({
    price: v.price,
    compareAtPrice: v.compareAtPrice,
    stock: v.stock,
    allowPreorder: v.product.allowPreorder,
    sale: v.flashSaleItems[0] ?? null,
  });
}

export interface BuiltLine {
  row: CartItemRow;
  dto: CartLineDto;
  /** Counted in the totals (no blocking issue). */
  counts: boolean;
  quantity: number;
  unitPrice: number;
  compareAtPrice: number | null;
  /** The running flash-sale item whose price is charged, if any. */
  flashSaleItemId: number | null;
  priceLine: { productId: number; categoryIds: number[]; unitPrice: number; quantity: number };
}

function buildLine(row: CartItemRow, quantity: number, issue: LineIssue | null): BuiltLine {
  const v = row.variant;
  const price = priceOf(v);
  const image = v.product.images[0];
  const status = stockStatus(v.stock, v.lowStockThreshold);
  return {
    row,
    counts: issue === null || issue === 'QUANTITY_REDUCED',
    quantity,
    unitPrice: price.unitPrice,
    compareAtPrice: price.compareAtPrice,
    flashSaleItemId: price.onFlashSale ? (v.flashSaleItems[0]?.id ?? null) : null,
    priceLine: {
      productId: v.product.id,
      categoryIds: [v.product.categoryId],
      unitPrice: price.unitPrice,
      quantity,
    },
    dto: {
      id: row.id,
      quantity,
      maxQuantity: issue === 'UNAVAILABLE' ? 0 : price.maxQuantity,
      product: {
        id: v.product.id,
        slug: v.product.slug,
        nameBn: v.product.nameBn,
        nameEn: v.product.nameEn,
        imageUrl: image ? publicUrlFor(image.path) : null,
      },
      variant: { id: v.id, sku: v.sku, labelBn: v.labelBn, labelEn: v.labelEn },
      unitPrice: toTaka(price.unitPrice),
      compareAtPrice: price.compareAtPrice === null ? null : toTaka(price.compareAtPrice),
      lineTotal: toTaka(price.unitPrice * quantity),
      onFlashSale: price.onFlashSale,
      isPreorder: v.product.allowPreorder && quantity > v.stock,
      stockStatus: status,
      stockLeft: status === 'LOW_STOCK' ? v.stock : null,
      issue,
    },
  };
}

export interface ComputedItems {
  lines: BuiltLine[];
  summary: PriceSummary;
  /** The applied coupon that still works, else null. */
  coupon: CouponRow | null;
  /** Set when the applied coupon stopped working and was taken off the cart. */
  couponRemoved: { code: string; reason: string } | null;
  blocked: boolean;
  dto: CartDto;
}
export interface ComputedCart extends ComputedItems {
  cart: CartRef | null;
}
interface ComputeOptions {
  zoneCharge?: number | null;
  phone?: string | null;
  now?: Date;
}

/**
 * The cart with current prices. Lines above what can be bought are lowered in the database
 * (QUANTITY_REDUCED, once). An applied coupon that no longer works (expired, used up, below its
 * minimum, used by `phone`) is taken off the cart and reported in `couponRemoved`.
 */
export async function computeCart(
  db: Db,
  cart: CartRef | null,
  opts: ComputeOptions = {},
): Promise<ComputedCart> {
  const now = opts.now ?? new Date();
  const rows = cart ? await repo.items(db, cart.id, now) : [];
  const coupon = cart?.couponId == null ? null : { id: cart.couponId };
  const computed = await computeItems(db, rows, coupon, { ...opts, now });
  for (const l of computed.lines) {
    if (l.dto.issue === 'QUANTITY_REDUCED') await repo.setQuantity(db, l.row.id, l.quantity);
  }
  if (cart && computed.couponRemoved) await repo.setCoupon(db, cart.id, null);
  return { cart, ...computed };
}

/**
 * Items at today's prices — the one calculation behind the cart, the checkout quote, the order and
 * the admin's manual order. Only reads.
 */
export async function computeItems(
  db: Db,
  rows: readonly CartItemRow[],
  couponRef: { id: number } | { code: string } | null,
  opts: ComputeOptions = {},
): Promise<ComputedItems> {
  const now = opts.now ?? new Date();
  const lines: BuiltLine[] = [];
  for (const row of rows) {
    const max = priceOf(row.variant).maxQuantity;
    if (!isShowable(row.variant)) lines.push(buildLine(row, row.quantity, 'UNAVAILABLE'));
    else if (max === 0) lines.push(buildLine(row, row.quantity, 'OUT_OF_STOCK'));
    else if (row.quantity > max) lines.push(buildLine(row, max, 'QUANTITY_REDUCED'));
    else lines.push(buildLine(row, row.quantity, null));
  }
  const settings = await repo.settings(db);
  const counted = lines.filter((l) => l.counts).map((l) => l.priceLine);
  const zoneCharge = opts.zoneCharge ?? null;

  let coupon: CouponRow | null = null;
  let rule: CouponRule | null = null;
  let couponRemoved: ComputedCart['couponRemoved'] = null;
  if (couponRef) {
    const found = await repo.coupon(db, couponRef);
    let problem = found ? couponStatusProblem(found, now) : COUPON_NOT_VALID;
    if (found && !problem && opts.phone && (await repo.couponUsedBy(db, found.id, opts.phone))) {
      problem = COUPON_USED_BY_PHONE;
    }
    if (found && !problem) {
      rule = toCouponRule(found, await couponCategories(db, found));
      problem =
        priceCart({ lines: counted, settings, zoneCharge, coupon: rule }).coupon?.problem ?? null;
    }
    if (problem) {
      couponRemoved = { code: found?.code ?? '', reason: problem };
      rule = null;
    } else coupon = found;
  }

  const s = priceCart({ lines: counted, settings, zoneCharge, coupon: rule });
  const blocked = lines.some((l) => !l.counts);
  const label = coupon && couponLabel(coupon);
  const dto: CartDto = {
    items: lines.map((l) => l.dto),
    itemCount: lines.length,
    summary: {
      subtotal: toTaka(s.subtotal),
      discount: toTaka(s.discount),
      deliveryCharge: s.deliveryCharge === null ? null : toTaka(s.deliveryCharge),
      total: toTaka(s.total),
      freeDelivery: s.freeDelivery && {
        threshold: toTaka(s.freeDelivery.threshold),
        remaining: toTaka(s.freeDelivery.remaining),
        progressPercent: s.freeDelivery.progressPercent,
        reached: s.freeDelivery.reached,
      },
      minimumOrder: {
        amount: toTaka(s.minimumOrder.amount),
        met: s.minimumOrder.met,
        remaining: toTaka(s.minimumOrder.remaining),
      },
      canCheckout: lines.length > 0 && !blocked && s.minimumOrder.met,
    },
    coupon:
      coupon && label && s.coupon
        ? {
            code: coupon.code,
            type: coupon.type,
            value: coupon.type === 'FIXED' ? toTaka(coupon.value) : coupon.value,
            labelEn: label.en,
            labelBn: label.bn,
            discount: toTaka(s.coupon.discount),
            freeDelivery: s.coupon.freeDelivery,
          }
        : null,
    couponRemoved,
  };
  return { lines, summary: s, coupon, couponRemoved, blocked, dto };
}

async function couponCategories(db: Db, c: CouponRow): Promise<Set<number>> {
  return c.scope === 'CATEGORIES'
    ? repo.categorySubtree(
        db,
        c.categories.map((x) => x.categoryId),
      )
    : new Set();
}

export async function cartView(db: Db, cart: CartRef | null, now = new Date()): Promise<CartDto> {
  return (await computeCart(db, cart, { now })).dto;
}

const couponInvalid = (message: string) => new AppError(400, ErrorCode.COUPON_INVALID, message);

/**
 * POST /cart/coupon: one coupon per cart (a new code replaces the old one). Checked now against the
 * cart; a signed-in customer's phone is checked for an earlier use (guests: at checkout).
 */
export async function applyCoupon(
  db: Db,
  req: Request,
  code: string,
  now = new Date(),
): Promise<CartDto> {
  const cart = await findCart(db, req);
  const computed = await computeCart(db, cart, { now });
  if (!cart || computed.lines.length === 0) throw couponInvalid('Add something to your cart first');
  const coupon = await repo.coupon(db, { code: code.trim().toUpperCase() });
  const status = coupon ? couponStatusProblem(coupon, now) : COUPON_NOT_VALID;
  if (!coupon || status) throw couponInvalid(status ?? COUPON_NOT_VALID);
  if (req.customerId !== undefined) {
    const phone = await repo.customerPhone(db, req.customerId);
    if (phone && (await repo.couponUsedBy(db, coupon.id, phone)))
      throw couponInvalid(COUPON_USED_BY_PHONE);
  }
  const rule = toCouponRule(coupon, await couponCategories(db, coupon));
  const settings = await repo.settings(db);
  const problem = priceCart({
    lines: computed.lines.filter((l) => l.counts).map((l) => l.priceLine),
    settings,
    zoneCharge: null,
    coupon: rule,
  }).coupon?.problem;
  if (problem) throw couponInvalid(problem);
  await repo.setCoupon(db, cart.id, coupon.id);
  await repo.touch(db, cart.id);
  return cartView(db, { ...cart, couponId: coupon.id }, now);
}

export async function removeCoupon(db: Db, req: Request): Promise<CartDto> {
  const cart = await findCart(db, req);
  if (cart?.couponId != null) {
    await repo.setCoupon(db, cart.id, null);
    return cartView(db, { ...cart, couponId: null });
  }
  return cartView(db, cart);
}

const outOfStock = (available: number, max: number) =>
  new AppError(
    409,
    ErrorCode.OUT_OF_STOCK,
    max === 0
      ? 'This item is out of stock'
      : available === 0
        ? `You already have all ${String(max)} available in your cart`
        : `Only ${String(available)} more available`,
    { available, maxQuantity: max },
  );

export async function addItem(
  db: Db,
  req: Request,
  res: Response,
  variantId: number,
  quantity: number,
): Promise<CartDto> {
  const variant = await repo.variant(db, variantId, new Date());
  if (!variant || !isShowable(variant)) throw notFound('Product not found');
  const max = priceOf(variant).maxQuantity;
  const cart = await ensureCart(db, req, res);
  const existing = await repo.itemByVariant(db, cart.id, variantId);
  const inCart = existing?.quantity ?? 0;
  if (inCart + quantity > max) throw outOfStock(Math.max(0, max - inCart), max);
  if (!existing && (await repo.countItems(db, cart.id)) >= MAX_LINES) {
    throw new AppError(
      409,
      ErrorCode.CART_FULL,
      `Your cart can hold up to ${String(MAX_LINES)} different items`,
    );
  }
  await repo.addQuantity(db, cart.id, variantId, quantity, Math.min(max, MAX_LINE_QUANTITY));
  await repo.touch(db, cart.id);
  return cartView(db, cart);
}

export type RefillProblem = 'UNAVAILABLE' | 'OUT_OF_STOCK' | 'CART_FULL' | 'QUANTITY_REDUCED';

/**
 * "Order again": puts an earlier order's items in the cart at today's prices, as far as they can be
 * bought. Items already in the cart are raised to the ordered quantity, not added on top, so
 * repeating it changes nothing. Returns, per item, how many are in the cart and what went wrong.
 */
export async function refillCart(
  db: Db,
  req: Request,
  res: Response,
  wanted: readonly { variantId: number | null; quantity: number }[],
): Promise<{ cart: CartDto; results: { quantity: number; problem: RefillProblem | null }[] }> {
  const cart = await ensureCart(db, req, res);
  let lines = await repo.countItems(db, cart.id);
  const results: { quantity: number; problem: RefillProblem | null }[] = [];
  for (const w of wanted) {
    const variant = w.variantId === null ? null : await repo.variant(db, w.variantId, new Date());
    if (!variant || !isShowable(variant)) {
      results.push({ quantity: 0, problem: 'UNAVAILABLE' });
      continue;
    }
    const max = priceOf(variant).maxQuantity;
    const existing = await repo.itemByVariant(db, cart.id, variant.id);
    if (max === 0) {
      results.push({ quantity: 0, problem: 'OUT_OF_STOCK' });
    } else if (!existing && lines >= MAX_LINES) {
      results.push({ quantity: 0, problem: 'CART_FULL' });
    } else {
      const quantity = Math.min(w.quantity, max);
      await repo.raiseQuantity(db, cart.id, variant.id, quantity);
      if (!existing) lines++;
      results.push({
        quantity: Math.max(quantity, existing?.quantity ?? 0),
        problem: quantity < w.quantity ? 'QUANTITY_REDUCED' : null,
      });
    }
  }
  await repo.touch(db, cart.id);
  return { cart: await cartView(db, cart), results };
}

export async function updateItem(
  db: Db,
  req: Request,
  itemId: number,
  quantity: number,
): Promise<CartDto> {
  const cart = await findCart(db, req);
  const item = cart && (await repo.item(db, cart.id, itemId));
  if (!cart || !item) throw notFound('This item is not in your cart');
  const variant = await repo.variant(db, item.variantId, new Date());
  if (!variant || !isShowable(variant)) throw notFound('Product not found');
  const max = priceOf(variant).maxQuantity;
  if (quantity > max) throw outOfStock(max, max);
  await repo.setQuantity(db, item.id, quantity);
  await repo.touch(db, cart.id);
  return cartView(db, cart);
}

export async function removeItem(db: Db, req: Request, itemId: number): Promise<CartDto> {
  const cart = await findCart(db, req);
  if (cart) {
    await repo.removeItem(db, cart.id, itemId);
    await repo.touch(db, cart.id);
  }
  return cartView(db, cart);
}

export async function clearCart(db: Db, req: Request): Promise<CartDto> {
  const cart = await findCart(db, req);
  if (cart) {
    await repo.clear(db, cart.id);
    await repo.touch(db, cart.id);
  }
  return cartView(db, cart);
}

/**
 * After sign-in: the guest cart (cookie) is added into the customer's cart and the cookie is
 * removed. Never fails the sign-in itself.
 */
export async function mergeGuestCart(
  db: Db,
  req: Request,
  res: Response,
  customerId: number,
): Promise<void> {
  const token = readCookie(req, CART_COOKIE);
  if (!token) return;
  try {
    const guest = await repo.findByToken(db, hashToken(token));
    if (guest) {
      const mine =
        (await repo.findByCustomer(db, customerId)) ?? (await repo.create(db, { customerId }));
      await repo.merge(db, guest.id, mine.id, MAX_LINE_QUANTITY);
    }
    res.clearCookie(CART_COOKIE, cookieOptions());
  } catch (error) {
    logger.warn({ err: error, customerId }, 'Could not merge the guest cart');
  }
}

export async function suggestionIds(db: Db, req: Request, take: number): Promise<number[]> {
  const cart = await findCart(db, req);
  const rows = cart ? await repo.items(db, cart.id, new Date()) : [];
  const categoryIds = [...new Set(rows.map((r) => r.variant.product.categoryId))];
  const productIds = [...new Set(rows.map((r) => r.variant.product.id))];
  return repo.suggestionIds(db, categoryIds, productIds, take);
}
