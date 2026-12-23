import { Prisma, type PrismaClient } from '../../generated/prisma/client.js';
import { toCsv } from '../../lib/csv.js';
import { DAY_MS, dhakaDate, dhakaDayStart } from '../../lib/dhaka-time.js';
import { toTaka } from '../../lib/money.js';
import { publicUrlFor } from '../uploads/storage.service.js';
import {
  type DashboardSchema,
  LOW_STOCK_ROWS,
  type SalesDaySchema,
  TOP_PRODUCT_DAYS,
  TOP_PRODUCTS,
  WEEK_DAYS,
} from './dashboard.schemas.js';
import type { z } from 'zod';

/**
 * Dashboard numbers (PDF 12). Sales are placed orders (plan.md Phase 9): orders received in the
 * period (cash on delivery at once, card when paid), except cancelled and returned ones. Days are
 * Bangladesh days.
 */
type Db = Pick<PrismaClient, '$queryRaw' | 'order' | 'orderItem' | 'productVariant'>;

const SOLD = Prisma.sql`receivedAt IS NOT NULL AND status NOT IN ('CANCELLED', 'RETURNED')`;
const DEFAULT_THRESHOLD = 20;

/** The first moment of the day `back` days before the Bangladesh day of `now`. */
const dayStartBefore = (now: Date, back: number) =>
  dhakaDayStart(dhakaDate(new Date(now.getTime() - back * DAY_MS)));

async function soldBetween(db: Db, from: Date, to: Date) {
  const [row] = await db.$queryRaw<{ orders: bigint; sales: bigint | null }[]>`
    SELECT COUNT(*) AS orders, CAST(SUM(total) AS SIGNED) AS sales
    FROM orders WHERE ${SOLD} AND receivedAt >= ${from} AND receivedAt < ${to}`;
  return { orders: Number(row?.orders ?? 0), sales: Number(row?.sales ?? 0) };
}

const percent = (now: number, before: number) =>
  before === 0 ? null : Math.round(((now - before) / before) * 1000) / 10;

export async function dashboard(
  db: Db,
  now = new Date(),
): Promise<z.infer<typeof DashboardSchema>> {
  const today = dayStartBefore(now, 0);
  const yesterday = dayStartBefore(now, 1);
  const weekFrom = dayStartBefore(now, WEEK_DAYS - 1);
  const topFrom = dayStartBefore(now, TOP_PRODUCT_DAYS - 1);
  const threshold = db.productVariant.fields.lowStockThreshold;

  const [t, y, pending, low, out, byStatus, top, lowList] = await Promise.all([
    soldBetween(db, today, now),
    soldBetween(db, yesterday, new Date(now.getTime() - DAY_MS)),
    db.order.count({ where: { status: 'PENDING' } }),
    db.productVariant.count({ where: { stock: { lte: threshold } } }),
    db.productVariant.count({ where: { stock: { lte: 0 } } }),
    db.$queryRaw<{ status: string; n: bigint }[]>`
      SELECT status, COUNT(*) AS n FROM orders
      WHERE receivedAt >= ${weekFrom} AND receivedAt < ${now} GROUP BY status`,
    db.$queryRaw<
      {
        productId: number | null;
        variantId: number | null;
        lastItemId: number;
        units: bigint;
      }[]
    >`
      SELECT oi.productId, oi.variantId, MAX(oi.id) AS lastItemId, CAST(SUM(oi.quantity) AS SIGNED) AS units
      FROM order_items oi JOIN orders o ON o.id = oi.orderId
      WHERE o.receivedAt IS NOT NULL AND o.status NOT IN ('CANCELLED', 'RETURNED')
        AND o.receivedAt >= ${topFrom} AND o.receivedAt < ${now}
      GROUP BY oi.productId, oi.variantId, CASE WHEN oi.variantId IS NULL THEN oi.sku END
      ORDER BY units DESC, lastItemId DESC LIMIT ${TOP_PRODUCTS}`,
    db.productVariant.findMany({
      where: { stock: { lte: threshold } },
      orderBy: [{ stock: 'asc' }, { id: 'asc' }],
      take: LOW_STOCK_ROWS,
      select: {
        id: true,
        productId: true,
        labelBn: true,
        labelEn: true,
        stock: true,
        lowStockThreshold: true,
        product: { select: { nameBn: true, nameEn: true } },
      },
    }),
  ]);

  // Names of the products sold: as the shop shows them now, or as ordered if the size is gone.
  const items = await db.orderItem.findMany({
    where: { id: { in: top.map((r) => r.lastItemId) } },
    select: {
      id: true,
      productNameBn: true,
      productNameEn: true,
      variantLabelBn: true,
      variantLabelEn: true,
      imagePath: true,
      variant: {
        select: {
          labelBn: true,
          labelEn: true,
          product: {
            select: {
              nameBn: true,
              nameEn: true,
              images: {
                orderBy: [{ sortOrder: 'asc' }, { id: 'asc' }],
                take: 1,
                select: { path: true },
              },
            },
          },
        },
      },
    },
  });
  const byId = new Map(items.map((i) => [i.id, i]));
  const count = (s: string) => Number(byStatus.find((r) => r.status === s)?.n ?? 0);

  return {
    date: dhakaDate(now),
    sales: {
      today: toTaka(t.sales),
      yesterday: toTaka(y.sales),
      changePercent: percent(t.sales, y.sales),
    },
    orders: { today: t.orders, yesterday: y.orders, change: t.orders - y.orders },
    pendingOrders: pending,
    lowStock: { items: low, outOfStock: out, threshold: DEFAULT_THRESHOLD },
    ordersByStatus: {
      from: dhakaDate(weekFrom),
      to: dhakaDate(now),
      PENDING: count('PENDING'),
      CONFIRMED: count('CONFIRMED') + count('PACKED'),
      SHIPPED: count('SHIPPED'),
      DELIVERED: count('DELIVERED'),
      CANCELLED: count('CANCELLED'),
    },
    topProducts: top.map((r) => {
      const i = byId.get(r.lastItemId);
      const v = i?.variant;
      const image = v?.product.images[0]?.path ?? i?.imagePath ?? null;
      return {
        productId: r.productId,
        variantId: r.variantId,
        nameBn: v?.product.nameBn ?? i?.productNameBn ?? '',
        nameEn: v?.product.nameEn ?? i?.productNameEn ?? '',
        sizeBn: v?.labelBn ?? i?.variantLabelBn ?? '',
        sizeEn: v?.labelEn ?? i?.variantLabelEn ?? '',
        imageUrl: image === null ? null : publicUrlFor(image),
        unitsSold: Number(r.units),
      };
    }),
    lowStockList: lowList.map((v) => ({
      productId: v.productId,
      variantId: v.id,
      nameBn: v.product.nameBn,
      nameEn: v.product.nameEn,
      sizeBn: v.labelBn,
      sizeEn: v.labelEn,
      stock: v.stock,
      threshold: v.lowStockThreshold,
    })),
  };
}

/** One bar per Bangladesh day, oldest first; today counts up to now. */
export async function salesByDay(
  db: Db,
  days: number,
  now = new Date(),
): Promise<z.infer<typeof SalesDaySchema>[]> {
  const from = dayStartBefore(now, days - 1);
  const rows = await db.$queryRaw<{ day: string; orders: bigint; sales: bigint }[]>`
    SELECT DATE_FORMAT(receivedAt + INTERVAL 6 HOUR, '%Y-%m-%d') AS day,
      COUNT(*) AS orders, CAST(SUM(total) AS SIGNED) AS sales
    FROM orders WHERE ${SOLD} AND receivedAt >= ${from} AND receivedAt < ${now}
    GROUP BY day`;
  const byDay = new Map(rows.map((r) => [r.day, r]));
  return Array.from({ length: days }, (_, i) => {
    const date = dhakaDate(new Date(from.getTime() + i * DAY_MS + DAY_MS / 2));
    const r = byDay.get(date);
    return { date, orders: Number(r?.orders ?? 0), sales: toTaka(Number(r?.sales ?? 0)) };
  });
}

export async function salesCsv(db: Db, days: number, now = new Date()) {
  const rows = await salesByDay(db, days, now);
  return toCsv([
    ['Date', 'Orders', 'Sales (Taka)'],
    ...rows.map((r) => [r.date, r.orders, r.sales]),
  ]);
}
