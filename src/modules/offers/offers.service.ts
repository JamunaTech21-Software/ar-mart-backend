import type { z } from 'zod';

import type { Prisma, PrismaClient } from '../../generated/prisma/client.js';
import { conflict, type FieldIssue, notFound, validationError } from '../../lib/http/errors.js';
import { logger } from '../../lib/logger.js';
import { toPoisha, toTaka } from '../../lib/money.js';
import {
  type CouponInput,
  couponProblems,
  type CouponSchema,
  type CreateCouponBody,
  type CreateFlashSaleBody,
  type FlashSaleInput,
  type FlashSaleSchema,
  type OfferRow,
  offerStatus,
  type OffersQuery,
  type OfferTab,
  TAB_OF,
  type UpdateCouponBody,
  type UpdateFlashSaleBody,
} from './offers.schemas.js';

/** Coupons & offers (PDF 19, plan.md P8-BE-04 and 05). The shop reads the same rows at once. */
type Db = PrismaClient;

const issues = (list: { path: string; message: string }[]): FieldIssue[] =>
  list.map((i) => ({ location: 'body', ...i }));

// ------------------------------------------------------------------ the list

const SALE_ROW = {
  id: true,
  titleEn: true,
  titleBn: true,
  startsAt: true,
  endsAt: true,
  isActive: true,
  createdAt: true,
  items: {
    select: {
      salePrice: true,
      quantityLimit: true,
      soldCount: true,
      variant: { select: { price: true } },
    },
  },
} satisfies Prisma.FlashSaleSelect;

/** GET /admin/coupons — coupons and flash sales together, newest first. */
export async function listOffers(db: Db, query: z.output<typeof OffersQuery>, now = new Date()) {
  const [coupons, sales] = await Promise.all([
    db.coupon.findMany({ orderBy: { id: 'desc' } }),
    db.flashSale.findMany({ orderBy: { id: 'desc' }, select: SALE_ROW }),
  ]);
  const rows: (OfferRow & { createdAt: Date })[] = [
    ...coupons.map((c) => ({
      kind: 'COUPON' as const,
      id: c.id,
      code: c.code,
      type: c.type,
      amount: c.type === 'FIXED' ? toTaka(c.value) : c.type === 'PERCENT' ? c.value : 0,
      minOrder: toTaka(c.minOrder),
      used: c.usedCount,
      limit: c.usageLimit,
      startsAt: c.startsAt?.toISOString() ?? null,
      endsAt: c.endsAt?.toISOString() ?? null,
      status: offerStatus({ ...c, used: c.usedCount, limit: c.usageLimit }, now),
      createdAt: c.createdAt,
    })),
    ...sales.map((s) => {
      const used = s.items.reduce((n, i) => n + i.soldCount, 0);
      const limit = s.items.reduce((n, i) => n + i.quantityLimit, 0);
      const cut = Math.max(
        0,
        ...s.items.map((i) =>
          i.variant.price > 0
            ? Math.round(((i.variant.price - i.salePrice) / i.variant.price) * 100)
            : 0,
        ),
      );
      return {
        kind: 'FLASH_SALE' as const,
        id: s.id,
        code: s.titleEn ?? s.titleBn ?? 'Flash sale',
        type: 'FLASH_SALE' as const,
        amount: cut,
        minOrder: null,
        used,
        limit,
        startsAt: s.startsAt.toISOString(),
        endsAt: s.endsAt.toISOString(),
        status: offerStatus({ ...s, used, limit }, now),
        createdAt: s.createdAt,
      };
    }),
  ].sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());

  const tabs: Record<OfferTab, number> = { all: rows.length, active: 0, scheduled: 0, expired: 0 };
  for (const r of rows) {
    const tab = TAB_OF[r.status];
    if (tab) tabs[tab]++;
  }
  const inTab = query.tab === 'all' ? rows : rows.filter((r) => TAB_OF[r.status] === query.tab);
  const start = (query.page - 1) * query.limit;
  return {
    rows: inTab.slice(start, start + query.limit).map(({ createdAt: _, ...r }) => r),
    total: inTab.length,
    tabs,
  };
}

// ------------------------------------------------------------------ coupons

const COUPON = {
  categories: { select: { category: { select: { id: true, nameBn: true, nameEn: true } } } },
  products: { select: { product: { select: { id: true, nameBn: true, nameEn: true } } } },
  _count: { select: { redemptions: true } },
} satisfies Prisma.CouponInclude;
type CouponFull = Prisma.CouponGetPayload<{ include: typeof COUPON }>;

const isLocked = (c: CouponFull) => c.usedCount > 0 || c._count.redemptions > 0;

function toCouponDto(c: CouponFull, now = new Date()): z.infer<typeof CouponSchema> {
  return {
    id: c.id,
    code: c.code,
    type: c.type,
    amount: c.type === 'FIXED' ? toTaka(c.value) : c.type === 'PERCENT' ? c.value : 0,
    minOrder: toTaka(c.minOrder),
    startsAt: c.startsAt?.toISOString() ?? null,
    endsAt: c.endsAt?.toISOString() ?? null,
    usageLimit: c.usageLimit,
    usedCount: c.usedCount,
    scope: c.scope,
    categories: c.categories.map((x) => x.category),
    products: c.products.map((x) => x.product),
    isActive: c.isActive,
    status: offerStatus({ ...c, used: c.usedCount, limit: c.usageLimit }, now),
    locked: isLocked(c),
  };
}

const findCoupon = async (db: Db, id: number) => {
  const c = await db.coupon.findUnique({ where: { id }, include: COUPON });
  if (!c) throw notFound('Coupon not found');
  return c;
};

/** GET /admin/coupons/:id — the form, filled in. */
export const getCoupon = async (db: Db, id: number) => toCouponDto(await findCoupon(db, id));

function fromCoupon(c: CouponFull): CouponInput {
  const dto = toCouponDto(c);
  return {
    code: c.code,
    type: c.type,
    amount: dto.amount,
    minOrder: dto.minOrder,
    startsAt: c.startsAt,
    endsAt: c.endsAt,
    usageLimit: c.usageLimit,
    scope: c.scope,
    categoryIds: dto.categories.map((x) => x.id),
    productIds: dto.products.map((x) => x.id),
    isActive: c.isActive,
  };
}

/** Problems that need the database: unknown categories or products, a code already taken. */
async function checkCoupon(db: Db, c: CouponInput, id: number | null) {
  const found = couponProblems(c);
  const [categories, products, sameCode] = await Promise.all([
    c.scope === 'CATEGORIES' && c.categoryIds.length
      ? db.category.count({ where: { id: { in: c.categoryIds } } })
      : 0,
    c.scope === 'PRODUCTS' && c.productIds.length
      ? db.product.count({ where: { id: { in: c.productIds } } })
      : 0,
    db.coupon.findUnique({ where: { code: c.code }, select: { id: true } }),
  ]);
  if (c.scope === 'CATEGORIES' && categories !== new Set(c.categoryIds).size)
    found.push({ path: 'categoryIds', message: 'A chosen category does not exist' });
  if (c.scope === 'PRODUCTS' && products !== new Set(c.productIds).size)
    found.push({ path: 'productIds', message: 'A chosen product does not exist' });
  if (found.length) throw validationError(issues(found));
  if (sameCode && sameCode.id !== id)
    throw conflict(`The code ${c.code} is already used by another coupon`);
}

const couponData = (c: CouponInput) => ({
  code: c.code,
  type: c.type,
  value: c.type === 'FIXED' ? toPoisha(c.amount) : c.type === 'PERCENT' ? c.amount : 0,
  minOrder: toPoisha(c.minOrder),
  startsAt: c.startsAt,
  endsAt: c.endsAt,
  usageLimit: c.usageLimit,
  scope: c.scope,
  isActive: c.isActive,
});
const links = (c: CouponInput) => ({
  categories: {
    create:
      c.scope === 'CATEGORIES'
        ? [...new Set(c.categoryIds)].map((categoryId) => ({ categoryId }))
        : [],
  },
  products: {
    create:
      c.scope === 'PRODUCTS' ? [...new Set(c.productIds)].map((productId) => ({ productId })) : [],
  },
});

/** POST /admin/coupons */
export async function createCoupon(
  db: Db,
  staffId: number,
  body: z.output<typeof CreateCouponBody>,
) {
  await checkCoupon(db, body, null);
  const c = await db.coupon.create({
    data: { ...couponData(body), ...links(body) },
    include: COUPON,
  });
  logger.info({ couponId: c.id, byStaffId: staffId }, 'Coupon created');
  return toCouponDto(c);
}

/** PATCH /admin/coupons/:id — only what is sent changes. */
export async function updateCoupon(
  db: Db,
  staffId: number,
  id: number,
  body: z.output<typeof UpdateCouponBody>,
) {
  const saved = await findCoupon(db, id);
  const merged: CouponInput = { ...fromCoupon(saved), ...stripUndefined(body) };
  if (isLocked(saved) && (merged.code !== saved.code || merged.type !== saved.type)) {
    throw conflict(
      'This coupon has been used, so its code and type cannot change. Make a new coupon',
    );
  }
  if (merged.usageLimit !== null && merged.usageLimit < saved.usedCount) {
    throw validationError(
      issues([
        {
          path: 'usageLimit',
          message: `It has been used ${String(saved.usedCount)} times already`,
        },
      ]),
    );
  }
  await checkCoupon(db, merged, id);
  const c = await db.$transaction(async (tx) => {
    await tx.couponCategory.deleteMany({ where: { couponId: id } });
    await tx.couponProduct.deleteMany({ where: { couponId: id } });
    return tx.coupon.update({
      where: { id },
      data: { ...couponData(merged), ...links(merged) },
      include: COUPON,
    });
  });
  logger.info({ couponId: id, byStaffId: staffId }, 'Coupon changed');
  return toCouponDto(c);
}

/** A PATCH body without the fields that were not sent. */
function stripUndefined<T extends object>(o: T): { [K in keyof T]?: Exclude<T[K], undefined> } {
  return Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined)) as {
    [K in keyof T]?: Exclude<T[K], undefined>;
  };
}

// ------------------------------------------------------------------ flash sales

const SALE = {
  items: {
    orderBy: { sortOrder: 'asc' },
    include: {
      variant: {
        select: {
          id: true,
          labelBn: true,
          labelEn: true,
          sku: true,
          price: true,
          product: { select: { id: true, nameBn: true, nameEn: true } },
        },
      },
    },
  },
} satisfies Prisma.FlashSaleInclude;
type SaleFull = Prisma.FlashSaleGetPayload<{ include: typeof SALE }>;

function toSaleDto(s: SaleFull, now = new Date()): z.infer<typeof FlashSaleSchema> {
  const used = s.items.reduce((n, i) => n + i.soldCount, 0);
  const limit = s.items.reduce((n, i) => n + i.quantityLimit, 0);
  return {
    id: s.id,
    titleBn: s.titleBn,
    titleEn: s.titleEn,
    startsAt: s.startsAt.toISOString(),
    endsAt: s.endsAt.toISOString(),
    isActive: s.isActive,
    status: offerStatus({ ...s, used, limit }, now),
    items: s.items.map((i) => ({
      variantId: i.variantId,
      productId: i.variant.product.id,
      nameBn: i.variant.product.nameBn,
      nameEn: i.variant.product.nameEn,
      labelBn: i.variant.labelBn,
      labelEn: i.variant.labelEn,
      sku: i.variant.sku,
      price: toTaka(i.variant.price),
      salePrice: toTaka(i.salePrice),
      units: i.quantityLimit,
      sold: i.soldCount,
    })),
  };
}

const findSale = async (db: Pick<Db, 'flashSale'>, id: number) => {
  const s = await db.flashSale.findUnique({ where: { id }, include: SALE });
  if (!s) throw notFound('Flash sale not found');
  return s;
};

export const getFlashSale = async (db: Db, id: number) => toSaleDto(await findSale(db, id));

async function checkSale(db: Db, s: FlashSaleInput, id: number | null) {
  const found: { path: string; message: string }[] = [];
  if (s.endsAt <= s.startsAt)
    found.push({ path: 'endsAt', message: 'The end is before the start' });
  const variants = await db.productVariant.findMany({
    where: { id: { in: s.items.map((i) => i.variantId) } },
    select: { id: true, price: true, sku: true },
  });
  const byId = new Map(variants.map((v) => [v.id, v]));
  s.items.forEach((item, index) => {
    const v = byId.get(item.variantId);
    if (!v)
      found.push({ path: `items.${String(index)}.variantId`, message: 'This size does not exist' });
    else if (toPoisha(item.salePrice) >= v.price)
      found.push({
        path: `items.${String(index)}.salePrice`,
        message: `Must be below the normal price ৳${String(toTaka(v.price))} (${v.sku})`,
      });
  });
  if (found.length) throw validationError(issues(found));
  if (!s.isActive) return;
  const other = await db.flashSale.findFirst({
    where: {
      isActive: true,
      startsAt: { lt: s.endsAt },
      endsAt: { gt: s.startsAt },
      ...(id === null ? {} : { id: { not: id } }),
    },
    select: { id: true, titleEn: true },
  });
  if (other) {
    throw conflict(
      `Another flash sale runs at that time: ${other.titleEn ?? `#${String(other.id)}`}`,
      {
        flashSaleId: other.id,
      },
    );
  }
}

/** POST /admin/flash-sales */
export async function createFlashSale(
  db: Db,
  staffId: number,
  body: z.output<typeof CreateFlashSaleBody>,
) {
  await checkSale(db, body, null);
  const s = await db.flashSale.create({
    data: {
      titleBn: body.titleBn,
      titleEn: body.titleEn,
      startsAt: body.startsAt,
      endsAt: body.endsAt,
      isActive: body.isActive,
      items: {
        create: body.items.map((i, sortOrder) => ({
          variantId: i.variantId,
          salePrice: toPoisha(i.salePrice),
          quantityLimit: i.units,
          sortOrder,
        })),
      },
    },
    include: SALE,
  });
  logger.info({ flashSaleId: s.id, byStaffId: staffId }, 'Flash sale created');
  return toSaleDto(s);
}

/**
 * PATCH /admin/flash-sales/:id. Units already sold are kept: a size cannot get fewer units than it
 * sold, and a size that sold units cannot be removed. Checked in the same statements as the shop's
 * sales, so an order at the same moment cannot slip past.
 */
export async function updateFlashSale(
  db: Db,
  staffId: number,
  id: number,
  body: z.output<typeof UpdateFlashSaleBody>,
) {
  const saved = await findSale(db, id);
  const merged: FlashSaleInput = {
    titleBn: saved.titleBn,
    titleEn: saved.titleEn,
    startsAt: saved.startsAt,
    endsAt: saved.endsAt,
    isActive: saved.isActive,
    items: saved.items.map((i) => ({
      variantId: i.variantId,
      salePrice: toTaka(i.salePrice),
      units: i.quantityLimit,
    })),
    ...stripUndefined(body),
  };
  await checkSale(db, merged, id);
  const keep = new Set(merged.items.map((i) => i.variantId));
  await db.$transaction(async (tx) => {
    for (const old of saved.items.filter((i) => !keep.has(i.variantId))) {
      const gone = await tx.flashSaleItem.deleteMany({ where: { id: old.id, soldCount: 0 } });
      if (gone.count !== 1)
        throw conflict(`${old.variant.sku} has sold units in this sale, so it cannot be removed`);
    }
    for (const [sortOrder, item] of merged.items.entries()) {
      const old = saved.items.find((i) => i.variantId === item.variantId);
      if (!old) {
        await tx.flashSaleItem.create({
          data: {
            flashSaleId: id,
            variantId: item.variantId,
            salePrice: toPoisha(item.salePrice),
            quantityLimit: item.units,
            sortOrder,
          },
        });
        continue;
      }
      const changed = await tx.flashSaleItem.updateMany({
        where: { id: old.id, soldCount: { lte: item.units } },
        data: { salePrice: toPoisha(item.salePrice), quantityLimit: item.units, sortOrder },
      });
      if (changed.count !== 1)
        throw conflict(`${old.variant.sku} has sold more units than ${String(item.units)} already`);
    }
    await tx.flashSale.update({
      where: { id },
      data: {
        titleBn: merged.titleBn,
        titleEn: merged.titleEn,
        startsAt: merged.startsAt,
        endsAt: merged.endsAt,
        isActive: merged.isActive,
      },
    });
  });
  logger.info({ flashSaleId: id, byStaffId: staffId }, 'Flash sale changed');
  return toSaleDto(await findSale(db, id));
}
