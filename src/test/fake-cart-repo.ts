import type {
  CartRef,
  CartRepository,
  CartVariantRow,
  CouponRow,
} from '../modules/cart/cart.repository.js';

/**
 * In-memory stand-in for cart.repository (same functions, `db` ignored).
 *   vi.mock('./cart.repository.js', async () => ({ cartRepository: (await import('../../test/fake-cart-repo.js')).fakeCartRepo }));
 */
interface CartRow {
  id: number;
  customerId: number | null;
  tokenHash: string | null;
  couponId: number | null;
  updatedAt: Date;
}
interface ItemRow {
  id: number;
  cartId: number;
  variantId: number;
  quantity: number;
  seq: number;
}

export const cartState = {
  carts: [] as CartRow[],
  items: [] as ItemRow[],
  variants: new Map<number, CartVariantRow>(),
  settings: { freeDeliveryOver: 100_000 as number | null, minimumOrder: 20_000 },
  coupons: [] as CouponRow[],
  /** Coupon uses: `${couponId}:${phone}`. */
  redemptions: new Set<string>(),
  /** Customer phones (customerPhone). */
  phones: new Map<number, string>(),
  /** Category parent links for categorySubtree. */
  categories: [] as { id: number; parentId: number | null }[],
  /** Product ids returned by suggestionIds, in order (test sets it). */
  products: [] as { id: number; categoryId: number; soldCount: number }[],
};
let nextId = 1;
let seq = 0;

export function resetFakeCart(): void {
  cartState.carts = [];
  cartState.items = [];
  cartState.variants.clear();
  cartState.settings = { freeDeliveryOver: 100_000, minimumOrder: 20_000 };
  cartState.products = [];
  cartState.coupons = [];
  cartState.redemptions.clear();
  cartState.phones.clear();
  cartState.categories = [];
}

const ref = (c: CartRow): CartRef => ({ id: c.id, couponId: c.couponId });
const variantOf = (id: number) => {
  const v = cartState.variants.get(id);
  if (!v) throw new Error(`fixture variant ${String(id)} missing`);
  return v;
};

export const fakeCartRepo: CartRepository = {
  findByCustomer: (_db, customerId) =>
    Promise.resolve(cartState.carts.find((c) => c.customerId === customerId) ?? null).then(
      (c) => c && ref(c),
    ),
  findByToken: (_db, tokenHash) =>
    Promise.resolve(
      cartState.carts.find((c) => c.tokenHash === tokenHash && c.customerId === null) ?? null,
    ).then((c) => c && ref(c)),
  create: (_db, owner) => {
    const customerId = 'customerId' in owner ? owner.customerId : null;
    if (customerId !== null && cartState.carts.some((c) => c.customerId === customerId)) {
      return Promise.reject(Object.assign(new Error('dup'), { code: 'P2002' }));
    }
    const row: CartRow = {
      id: nextId++,
      customerId,
      tokenHash: 'tokenHash' in owner ? owner.tokenHash : null,
      couponId: null,
      updatedAt: new Date(),
    };
    cartState.carts.push(row);
    return Promise.resolve(ref(row));
  },
  touch: (_db, cartId) => {
    const c = cartState.carts.find((x) => x.id === cartId);
    if (c) c.updatedAt = new Date();
    return Promise.resolve();
  },
  items: (_db, cartId) =>
    Promise.resolve(
      cartState.items
        .filter((i) => i.cartId === cartId)
        .sort((a, b) => a.seq - b.seq)
        .map((i) => ({ id: i.id, quantity: i.quantity, variant: variantOf(i.variantId) })),
    ),
  variant: (_db, variantId) => Promise.resolve(cartState.variants.get(variantId) ?? null),
  variants: (_db, ids) =>
    Promise.resolve([...cartState.variants.values()].filter((v) => ids.includes(v.id))),
  item: (_db, cartId, itemId) =>
    Promise.resolve(
      cartState.items.find((i) => i.id === itemId && i.cartId === cartId) ?? null,
    ).then((i) => i && { id: i.id, variantId: i.variantId, quantity: i.quantity }),
  itemByVariant: (_db, cartId, variantId) =>
    Promise.resolve(
      cartState.items.find((i) => i.cartId === cartId && i.variantId === variantId) ?? null,
    ).then((i) => i && { id: i.id, quantity: i.quantity }),
  countItems: (_db, cartId) =>
    Promise.resolve(cartState.items.filter((i) => i.cartId === cartId).length),
  addQuantity: (_db, cartId, variantId, quantity, max) => {
    const i = cartState.items.find((x) => x.cartId === cartId && x.variantId === variantId);
    if (i) i.quantity = Math.min(max, i.quantity + quantity);
    else
      cartState.items.push({
        id: nextId++,
        cartId,
        variantId,
        quantity: Math.min(max, quantity),
        seq: seq++,
      });
    return Promise.resolve();
  },
  raiseQuantity: (_db, cartId, variantId, quantity) => {
    const i = cartState.items.find((x) => x.cartId === cartId && x.variantId === variantId);
    if (i) i.quantity = Math.max(i.quantity, quantity);
    else cartState.items.push({ id: nextId++, cartId, variantId, quantity, seq: seq++ });
    return Promise.resolve();
  },
  setQuantity: (_db, itemId, quantity) => {
    const i = cartState.items.find((x) => x.id === itemId);
    if (i) i.quantity = quantity;
    return Promise.resolve();
  },
  removeItem: (_db, cartId, itemId) => {
    cartState.items = cartState.items.filter((i) => !(i.id === itemId && i.cartId === cartId));
    return Promise.resolve();
  },
  clear: (_db, cartId) => {
    cartState.items = cartState.items.filter((i) => i.cartId !== cartId);
    return Promise.resolve();
  },
  merge: (_db, guestCartId, customerCartId, maxLine) => {
    for (const g of cartState.items.filter((i) => i.cartId === guestCartId)) {
      const m = cartState.items.find(
        (i) => i.cartId === customerCartId && i.variantId === g.variantId,
      );
      if (m) m.quantity = Math.min(maxLine, m.quantity + g.quantity);
      else cartState.items.push({ ...g, id: nextId++, cartId: customerCartId, seq: seq++ });
    }
    cartState.items = cartState.items.filter((i) => i.cartId !== guestCartId);
    cartState.carts = cartState.carts.filter((c) => c.id !== guestCartId);
    return Promise.resolve();
  },
  coupon: (_db, where) =>
    Promise.resolve(
      cartState.coupons.find((c) => ('id' in where ? c.id === where.id : c.code === where.code)) ??
        null,
    ),
  setCoupon: (_db, cartId, couponId) => {
    const c = cartState.carts.find((x) => x.id === cartId);
    if (c) c.couponId = couponId;
    return Promise.resolve();
  },
  couponUsedBy: (_db, couponId, phone) =>
    Promise.resolve(cartState.redemptions.has(`${String(couponId)}:${phone}`)),
  categorySubtree: (_db, ids) => {
    const out = new Set<number>(ids);
    let grew = true;
    while (grew) {
      grew = false;
      for (const c of cartState.categories) {
        if (c.parentId !== null && out.has(c.parentId) && !out.has(c.id)) {
          out.add(c.id);
          grew = true;
        }
      }
    }
    return Promise.resolve(out);
  },
  customerPhone: (_db, customerId) => Promise.resolve(cartState.phones.get(customerId) ?? null),
  settings: () => Promise.resolve({ ...cartState.settings }),
  suggestionIds: (_db, categoryIds, exclude, take) => {
    const pool = cartState.products
      .filter((p) => !exclude.includes(p.id))
      .sort((a, b) => b.soldCount - a.soldCount);
    const near = pool.filter((p) => categoryIds.includes(p.categoryId));
    const rest = pool.filter((p) => !categoryIds.includes(p.categoryId));
    return Promise.resolve([...near, ...rest].slice(0, take).map((p) => p.id));
  },
};

/** A variant fixture as the repository returns it (poisha). */
export function addVariant(
  id: number,
  o: {
    productId?: number;
    price?: number;
    compareAt?: number | null;
    stock?: number;
    preorder?: boolean;
    published?: boolean;
    categoryId?: number;
    sale?: { salePrice: number; quantityLimit: number; soldCount: number; id?: number };
  } = {},
): void {
  const productId = o.productId ?? id;
  cartState.variants.set(id, {
    id,
    sku: `AM-${String(id)}`,
    labelBn: '২৫০ গ্রাম',
    labelEn: '250g',
    price: o.price ?? 18000,
    compareAtPrice: o.compareAt === undefined ? 21000 : o.compareAt,
    stock: o.stock ?? 50,
    lowStockThreshold: 10,
    product: {
      id: productId,
      slug: `product-${String(productId)}`,
      nameBn: `পণ্য ${String(productId)}`,
      nameEn: `Product ${String(productId)}`,
      status: o.published === false ? 'DRAFT' : 'PUBLISHED',
      defaultVariantId: id,
      allowPreorder: o.preorder ?? false,
      categoryId: o.categoryId ?? 10,
      images: [],
    },
    flashSaleItems: o.sale ? [{ id: o.sale.id ?? id * 100, ...o.sale }] : [],
  });
}

/** A coupon fixture (poisha), active with no dates unless given. */
export function addCoupon(
  id: number,
  code: string,
  o: Partial<Omit<CouponRow, 'id' | 'code' | 'categories' | 'products'>> & {
    categoryIds?: number[];
    productIds?: number[];
  } = {},
): void {
  cartState.coupons.push({
    id,
    code,
    type: o.type ?? 'PERCENT',
    value: o.value ?? 10,
    minOrder: o.minOrder ?? 0,
    usageLimit: o.usageLimit ?? null,
    usedCount: o.usedCount ?? 0,
    startsAt: o.startsAt ?? null,
    endsAt: o.endsAt ?? null,
    isActive: o.isActive ?? true,
    scope: o.scope ?? 'ALL',
    categories: (o.categoryIds ?? []).map((categoryId) => ({ categoryId })),
    products: (o.productIds ?? []).map((productId) => ({ productId })),
  });
}
