import type { PrismaClient } from '../../generated/prisma/client.js';
import { conflict, notFound } from '../../lib/http/errors.js';
import {
  productSummarySelect,
  type ProductSummary,
  SHOWABLE_PRODUCT,
  toProductSummary,
} from '../catalog/product-summary.js';
import type { WishlistState } from './wishlist.schemas.js';

export const MAX_WISHLIST = 200;
type Db = Pick<PrismaClient, 'wishlistItem' | 'product'>;

const isDuplicate = (error: unknown) => (error as { code?: unknown } | null)?.code === 'P2002';

/**
 * Wishlisted products that can still be shown, newest first. A product that is unpublished later
 * stays in the table (it comes back if republished) but is left out of the list, ids and count.
 */
export async function wishlistProductIds(db: Db, customerId: number): Promise<number[]> {
  const items = await db.wishlistItem.findMany({
    where: { customerId },
    orderBy: [{ createdAt: 'desc' }, { productId: 'desc' }],
    select: { productId: true },
  });
  if (items.length === 0) return [];
  const shown = await db.product.findMany({
    where: { id: { in: items.map((i) => i.productId) }, ...SHOWABLE_PRODUCT },
    select: { id: true },
  });
  const ok = new Set(shown.map((p) => p.id));
  return items.map((i) => i.productId).filter((id) => ok.has(id));
}

/** One page of product cards, in wishlist order. */
export async function wishlistPage(
  db: Db,
  customerId: number,
  page: number,
  limit: number,
): Promise<{ cards: ProductSummary[]; total: number }> {
  const ids = await wishlistProductIds(db, customerId);
  const pageIds = ids.slice((page - 1) * limit, page * limit);
  if (pageIds.length === 0) return { cards: [], total: ids.length };
  const rows = await db.product.findMany({
    where: { id: { in: pageIds } },
    select: productSummarySelect(new Date()),
  });
  const byId = new Map(rows.map((r) => [r.id, r]));
  const cards = pageIds.flatMap((id) => {
    const row = byId.get(id);
    const card = row ? toProductSummary(row) : null;
    return card ? [card] : [];
  });
  return { cards, total: ids.length };
}

/** PUT: adding twice is fine (no error, no duplicate). Unknown or hidden product → 404. */
export async function addToWishlist(
  db: Db,
  customerId: number,
  productId: number,
): Promise<WishlistState> {
  const product = await db.product.findFirst({
    where: { id: productId, ...SHOWABLE_PRODUCT },
    select: { id: true },
  });
  if (!product) throw notFound('Product not found');
  const existing = await db.wishlistItem.findFirst({
    where: { customerId, productId },
    select: { productId: true },
  });
  if (!existing) {
    if ((await db.wishlistItem.count({ where: { customerId } })) >= MAX_WISHLIST) {
      throw conflict(`Your wishlist is full (${String(MAX_WISHLIST)} products). Remove some first`);
    }
    try {
      await db.wishlistItem.create({ data: { customerId, productId } });
    } catch (error) {
      if (!isDuplicate(error)) throw error; // the same heart clicked twice at once
    }
  }
  return { productId, inWishlist: true, count: (await wishlistProductIds(db, customerId)).length };
}

/** DELETE: removing something that isn't there is fine too. */
export async function removeFromWishlist(
  db: Db,
  customerId: number,
  productId: number,
): Promise<WishlistState> {
  await db.wishlistItem.deleteMany({ where: { customerId, productId } });
  return { productId, inWishlist: false, count: (await wishlistProductIds(db, customerId)).length };
}
