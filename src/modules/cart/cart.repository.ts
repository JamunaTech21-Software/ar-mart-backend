import type { Prisma, PrismaClient } from '../../generated/prisma/client.js';
import { SHOWABLE_PRODUCT } from '../catalog/product-summary.js';

/**
 * Every database read and write the cart makes. Kept in one place so the cart service is plain
 * logic, and so tests can swap this module for an in-memory one.
 */
type Db = Pick<
  PrismaClient,
  | 'cart'
  | 'cartItem'
  | 'productVariant'
  | 'product'
  | 'storeSetting'
  | 'coupon'
  | 'couponRedemption'
  | 'category'
  | 'customer'
  | '$transaction'
  | '$executeRaw'
>;

const COUPON_SELECT = {
  id: true,
  code: true,
  type: true,
  value: true,
  minOrder: true,
  usageLimit: true,
  usedCount: true,
  startsAt: true,
  endsAt: true,
  isActive: true,
  scope: true,
  categories: { select: { categoryId: true } },
  products: { select: { productId: true } },
} satisfies Prisma.CouponSelect;
export type CouponRow = Prisma.CouponGetPayload<{ select: typeof COUPON_SELECT }>;

export interface CartRef {
  id: number;
  couponId: number | null;
}

const runningSale = (now: Date) =>
  ({
    where: { flashSale: { isActive: true, startsAt: { lte: now }, endsAt: { gt: now } } },
    select: { id: true, salePrice: true, quantityLimit: true, soldCount: true },
    orderBy: { flashSale: { endsAt: 'asc' } },
  }) satisfies Prisma.ProductVariant$flashSaleItemsArgs;

const variantSelect = (now: Date) =>
  ({
    id: true,
    sku: true,
    labelBn: true,
    labelEn: true,
    price: true,
    compareAtPrice: true,
    stock: true,
    lowStockThreshold: true,
    product: {
      select: {
        id: true,
        slug: true,
        nameBn: true,
        nameEn: true,
        status: true,
        defaultVariantId: true,
        allowPreorder: true,
        categoryId: true,
        images: {
          select: { path: true },
          orderBy: [{ sortOrder: 'asc' }, { id: 'asc' }],
          take: 1,
        },
      },
    },
    flashSaleItems: runningSale(now),
  }) satisfies Prisma.ProductVariantSelect;

export interface CartVariantRow {
  id: number;
  sku: string;
  labelBn: string;
  labelEn: string;
  price: number;
  compareAtPrice: number | null;
  stock: number;
  lowStockThreshold: number;
  product: {
    id: number;
    slug: string;
    nameBn: string;
    nameEn: string;
    status: string;
    defaultVariantId: number | null;
    allowPreorder: boolean;
    categoryId: number;
    images: { path: string }[];
  };
  flashSaleItems: { id: number; salePrice: number; quantityLimit: number; soldCount: number }[];
}

export interface CartItemRow {
  id: number;
  quantity: number;
  variant: CartVariantRow;
}

export const cartRepository = {
  findByCustomer: (db: Db, customerId: number): Promise<CartRef | null> =>
    db.cart.findUnique({ where: { customerId }, select: { id: true, couponId: true } }),

  findByToken: (db: Db, tokenHash: string): Promise<CartRef | null> =>
    db.cart.findFirst({
      where: { tokenHash, customerId: null },
      select: { id: true, couponId: true },
    }),

  create: (db: Db, owner: { customerId: number } | { tokenHash: string }): Promise<CartRef> =>
    db.cart.create({ data: owner, select: { id: true, couponId: true } }),

  /** Marks the cart as used (guest carts unused for 30 days are deleted). */
  touch: async (db: Db, cartId: number): Promise<void> => {
    await db.cart.update({ where: { id: cartId }, data: { updatedAt: new Date() } });
  },

  items: (db: Db, cartId: number, now: Date): Promise<CartItemRow[]> =>
    db.cartItem.findMany({
      where: { cartId },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      select: { id: true, quantity: true, variant: { select: variantSelect(now) } },
    }),

  variant: (db: Db, variantId: number, now: Date): Promise<CartVariantRow | null> =>
    db.productVariant.findUnique({ where: { id: variantId }, select: variantSelect(now) }),

  variants: (db: Db, ids: readonly number[], now: Date): Promise<CartVariantRow[]> =>
    db.productVariant.findMany({ where: { id: { in: [...ids] } }, select: variantSelect(now) }),

  item: (
    db: Db,
    cartId: number,
    itemId: number,
  ): Promise<{ id: number; variantId: number; quantity: number } | null> =>
    db.cartItem.findFirst({
      where: { id: itemId, cartId },
      select: { id: true, variantId: true, quantity: true },
    }),

  itemByVariant: (
    db: Db,
    cartId: number,
    variantId: number,
  ): Promise<{ id: number; quantity: number } | null> =>
    db.cartItem.findUnique({
      where: { cartId_variantId: { cartId, variantId } },
      select: { id: true, quantity: true },
    }),

  countItems: (db: Db, cartId: number): Promise<number> => db.cartItem.count({ where: { cartId } }),

  /**
   * Adds to the line for this variant (creating it), never above `max`. One statement, so quick
   * clicks at the same moment are all counted.
   */
  addQuantity: async (
    db: Db,
    cartId: number,
    variantId: number,
    quantity: number,
    max: number,
  ): Promise<void> => {
    await db.$executeRaw`INSERT INTO cart_items (cartId, variantId, quantity, createdAt, updatedAt)
      VALUES (${cartId}, ${variantId}, ${Math.min(max, quantity)}, UTC_TIMESTAMP(3), UTC_TIMESTAMP(3))
      ON DUPLICATE KEY UPDATE quantity = LEAST(quantity + ${quantity}, ${max}), updatedAt = UTC_TIMESTAMP(3)`;
  },

  /**
   * Makes sure the cart holds at least `quantity` of this variant. One statement, so a double click
   * on "Order again" neither doubles the quantity nor fails.
   */
  raiseQuantity: async (
    db: Db,
    cartId: number,
    variantId: number,
    quantity: number,
  ): Promise<void> => {
    await db.$executeRaw`INSERT INTO cart_items (cartId, variantId, quantity, createdAt, updatedAt)
      VALUES (${cartId}, ${variantId}, ${quantity}, UTC_TIMESTAMP(3), UTC_TIMESTAMP(3))
      ON DUPLICATE KEY UPDATE quantity = GREATEST(quantity, ${quantity}), updatedAt = UTC_TIMESTAMP(3)`;
  },

  setQuantity: async (db: Db, itemId: number, quantity: number): Promise<void> => {
    await db.cartItem.update({ where: { id: itemId }, data: { quantity } });
  },

  removeItem: async (db: Db, cartId: number, itemId: number): Promise<void> => {
    await db.cartItem.deleteMany({ where: { id: itemId, cartId } });
  },

  clear: async (db: Db, cartId: number): Promise<void> => {
    await db.$transaction([
      db.cartItem.deleteMany({ where: { cartId } }),
      db.cart.update({ where: { id: cartId }, data: { couponId: null } }),
    ]);
  },

  /**
   * Moves a guest cart into the customer's cart (quantities added, at most 99 a line; the guest
   * coupon is kept if the customer cart has none) and deletes the guest cart.
   */
  merge: async (
    db: Db,
    guestCartId: number,
    customerCartId: number,
    maxLine: number,
  ): Promise<void> => {
    await db.$transaction(async (tx) => {
      const [guest, mine] = await Promise.all([
        tx.cart.findUnique({
          where: { id: guestCartId },
          select: { couponId: true, items: { select: { variantId: true, quantity: true } } },
        }),
        tx.cart.findUnique({
          where: { id: customerCartId },
          select: {
            couponId: true,
            items: { select: { id: true, variantId: true, quantity: true } },
          },
        }),
      ]);
      if (!guest || !mine) return;
      const byVariant = new Map(mine.items.map((i) => [i.variantId, i]));
      for (const g of guest.items) {
        const m = byVariant.get(g.variantId);
        if (m)
          await tx.cartItem.update({
            where: { id: m.id },
            data: { quantity: Math.min(maxLine, m.quantity + g.quantity) },
          });
        else
          await tx.cartItem.create({
            data: {
              cartId: customerCartId,
              variantId: g.variantId,
              quantity: Math.min(maxLine, g.quantity),
            },
          });
      }
      await tx.cart.update({
        where: { id: customerCartId },
        data: { couponId: mine.couponId ?? guest.couponId, updatedAt: new Date() },
      });
      await tx.cart.delete({ where: { id: guestCartId } });
    });
  },

  coupon: (db: Db, where: { id: number } | { code: string }): Promise<CouponRow | null> =>
    db.coupon.findFirst({ where, select: COUPON_SELECT }),

  setCoupon: async (db: Db, cartId: number, couponId: number | null): Promise<void> => {
    await db.cart.update({ where: { id: cartId }, data: { couponId } });
  },

  /** Has this phone already used the coupon (one use per phone)? */
  couponUsedBy: async (db: Db, couponId: number, phone: string): Promise<boolean> =>
    (await db.couponRedemption.count({ where: { couponId, phone } })) > 0,

  /** The given categories and all their sub-categories. */
  categorySubtree: async (db: Db, ids: number[]): Promise<Set<number>> => {
    const rows = await db.category.findMany({ select: { id: true, parentId: true } });
    const children = new Map<number, number[]>();
    for (const r of rows)
      if (r.parentId !== null)
        children.set(r.parentId, [...(children.get(r.parentId) ?? []), r.id]);
    const out = new Set<number>();
    const stack = [...ids];
    while (stack.length) {
      const id = stack.pop();
      if (id === undefined || out.has(id)) continue;
      out.add(id);
      stack.push(...(children.get(id) ?? []));
    }
    return out;
  },

  customerPhone: async (db: Db, customerId: number): Promise<string | null> =>
    (await db.customer.findUnique({ where: { id: customerId }, select: { phone: true } }))?.phone ??
    null,

  settings: async (db: Db): Promise<{ freeDeliveryOver: number | null; minimumOrder: number }> => {
    const s = await db.storeSetting.findUnique({
      where: { id: 1 },
      select: { freeDeliveryOver: true, minimumOrder: true },
    });
    return s ?? { freeDeliveryOver: null, minimumOrder: 0 };
  },

  /** "You may also like": same categories as the cart first, then best sellers. */
  suggestionIds: async (
    db: Db,
    categoryIds: number[],
    excludeProductIds: number[],
    take: number,
  ): Promise<number[]> => {
    const notIn = { id: { notIn: excludeProductIds } };
    const order = [{ soldCount: 'desc' as const }, { id: 'asc' as const }];
    const near = categoryIds.length
      ? await db.product.findMany({
          where: { ...SHOWABLE_PRODUCT, ...notIn, categoryId: { in: categoryIds } },
          orderBy: order,
          take,
          select: { id: true },
        })
      : [];
    if (near.length >= take) return near.map((p) => p.id);
    const more = await db.product.findMany({
      where: {
        ...SHOWABLE_PRODUCT,
        id: { notIn: [...excludeProductIds, ...near.map((p) => p.id)] },
      },
      orderBy: order,
      take: take - near.length,
      select: { id: true },
    });
    return [...near, ...more].map((p) => p.id);
  },
};
export type CartRepository = typeof cartRepository;
