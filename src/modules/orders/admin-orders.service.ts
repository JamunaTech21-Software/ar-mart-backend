import type { z } from 'zod';

import type { OrderStatus, Prisma, PrismaClient } from '../../generated/prisma/client.js';
import { DAY_MS, dhakaDate, dhakaDayStart } from '../../lib/dhaka-time.js';
import { AppError, conflict, ErrorCode, notFound } from '../../lib/http/errors.js';
import { toTaka } from '../../lib/money.js';
import { readSearch } from '../admin/search.service.js';
import { ORDER_STATUSES } from '../checkout/checkout.schemas.js';
import { getStoreInfo } from '../content/store-info.service.js';
import {
  type AdminOrderRow,
  type AdminOrdersQuery,
  type AdminStatusBody,
  type BulkOrdersBody,
  type BulkOrdersResult,
  type OrderFilterInput,
  type Tab,
  TABS,
} from './admin-orders.schemas.js';
import { canSend, codDue } from './couriers.js';
import { canMove } from './order-progress.js';
import { type SmsOrder, type SmsOutcome, tellCustomer } from './order-sms.js';
import { moveOrder } from './orders.service.js';

/** Order list of the admin panel (PDF 13, plan.md P7-BE-01 and 02). */
type Db = PrismaClient;

export const ROW = {
  id: true,
  orderNo: true,
  createdAt: true,
  receivedAt: true,
  name: true,
  phone: true,
  total: true,
  paymentMethod: true,
  paymentStatus: true,
  status: true,
  courierName: true,
  trackingCode: true,
  courierCode: true,
  codAmount: true,
  thana: { select: { nameBn: true, nameEn: true } },
  district: { select: { nameBn: true, nameEn: true } },
  items: { select: { quantity: true } },
} satisfies Prisma.OrderSelect;
export type AdminRow = Prisma.OrderGetPayload<{ select: typeof ROW }>;

export const nextStatuses = (from: OrderStatus): OrderStatus[] =>
  ORDER_STATUSES.filter((to) => canMove(from, to));

export const toRow = (o: AdminRow): AdminOrderRow => ({
  orderNo: o.orderNo ?? '',
  receivedAt: (o.receivedAt ?? o.createdAt).toISOString(),
  name: o.name,
  phone: o.phone,
  thana: o.thana,
  district: o.district,
  itemCount: o.items.length,
  unitCount: o.items.reduce((sum, i) => sum + i.quantity, 0),
  total: toTaka(o.total),
  paymentMethod: o.paymentMethod,
  paymentStatus: o.paymentStatus,
  status: o.status,
  nextStatuses: nextStatuses(o.status),
  canSendToCourier: canSend(o.status),
  codDue: toTaka(codDue(o)),
});

/** `days` = 1 for today, 7 for today and the six days before. */
const startOfDays = (days: number, now: Date) =>
  new Date(dhakaDayStart(dhakaDate(now)).getTime() - (days - 1) * DAY_MS);
const PERIOD_DAYS = { today: 1, '7d': 7, '30d': 30 } as const;

/** Every filter except the tab. Card orders never paid are left out unless asked for. */
export function orderFilter(query: OrderFilterInput, now: Date): Prisma.OrderWhereInput {
  const { from, to, period } = query;
  const range: { gte?: Date; lt?: Date } = {};
  if (from !== undefined || to !== undefined) {
    if (from !== undefined) range.gte = dhakaDayStart(from);
    if (to !== undefined) range.lt = new Date(dhakaDayStart(to).getTime() + DAY_MS);
  } else if (period !== 'all') {
    range.gte = startOfDays(PERIOD_DAYS[period], now);
  }
  const anyDate = Object.keys(range).length === 0;
  const where: Prisma.OrderWhereInput = query.unpaidCards
    ? { receivedAt: null, ...(anyDate ? {} : { createdAt: range }) }
    : { receivedAt: anyDate ? { not: null } : range };
  if (query.payment !== undefined) where.paymentMethod = query.payment;
  if (query.paymentStatus !== undefined) where.paymentStatus = query.paymentStatus;
  if (query.zone !== undefined) where.zoneId = query.zone;
  if (query.q !== undefined) {
    const { orderNo, phone, words } = readSearch(query.q);
    where.OR = [
      ...(orderNo ? [{ orderNo: { startsWith: orderNo } }] : []),
      ...(phone ? [{ phone: { contains: phone } }] : []),
      { AND: words.map((w) => ({ name: { contains: w } })) },
    ];
  }
  return where;
}

export const inTab = (tab: Tab): Prisma.OrderWhereInput => {
  const statuses = TABS[tab];
  return statuses === null ? {} : { status: { in: [...statuses] } };
};
/** Newest first. Orders never paid have no receivedAt, so they fall back to their id. */
export const NEWEST = [
  { receivedAt: 'desc' },
  { id: 'desc' },
] satisfies Prisma.OrderOrderByWithRelationInput[];

/** Adds up the statuses of each tab. */
export function tabCounts(byStatus: ReadonlyMap<OrderStatus, number>): Record<Tab, number> {
  const all = [...byStatus.values()].reduce((sum, n) => sum + n, 0);
  return Object.fromEntries(
    Object.entries(TABS).map(([tab, statuses]) => [
      tab,
      statuses === null
        ? all
        : (statuses as readonly OrderStatus[]).reduce((n, s) => n + (byStatus.get(s) ?? 0), 0),
    ]),
  ) as Record<Tab, number>;
}

export async function listOrders(
  db: Db,
  query: z.output<typeof AdminOrdersQuery>,
  now = new Date(),
) {
  const where = orderFilter(query, now);
  const received = { receivedAt: { not: null } } satisfies Prisma.OrderWhereInput;
  const [rows, groups, newToday, awaitingConfirmation, toShip, cancelled7Days, zones] =
    await Promise.all([
      db.order.findMany({
        where: { ...where, ...inTab(query.tab) },
        orderBy: NEWEST,
        skip: (query.page - 1) * query.limit,
        take: query.limit,
        select: ROW,
      }),
      db.order.groupBy({ by: ['status'], where, _count: { _all: true } }),
      db.order.count({ where: { receivedAt: { gte: startOfDays(1, now) } } }),
      db.order.count({ where: { ...received, ...inTab('pending') } }),
      db.order.count({ where: { ...received, ...inTab('confirmed') } }),
      db.order.count({
        where: {
          ...received,
          status: 'CANCELLED',
          history: {
            some: { kind: 'STATUS', status: 'CANCELLED', createdAt: { gte: startOfDays(7, now) } },
          },
        },
      }),
      db.deliveryZone.findMany({
        orderBy: [{ sortOrder: 'asc' }, { id: 'asc' }],
        select: { id: true, nameBn: true, nameEn: true },
      }),
    ]);
  const tabs = tabCounts(new Map(groups.map((g) => [g.status, g._count._all])));
  return {
    rows: rows.map(toRow),
    total: tabs[query.tab],
    tabs,
    summary: { newToday, awaitingConfirmation, toShip, cancelled7Days },
    zones,
  };
}

export const findAdminRow = (db: Db, orderNo: string) =>
  db.order.findUnique({ where: { orderNo }, select: ROW });
export const hotlineOf = async (db: Db) => (await getStoreInfo(db)).hotline;

/** PATCH /admin/orders/:orderNo/status */
export async function setOrderStatus(
  db: Db,
  staffId: number,
  orderNo: string,
  body: z.input<typeof AdminStatusBody>,
): Promise<{ order: AdminOrderRow; sms: SmsOutcome }> {
  const row = await findAdminRow(db, orderNo);
  if (!row) throw notFound('Order not found');
  if (row.status !== body.from) {
    throw conflict(`This order was changed by someone else: it is ${row.status} now`, {
      status: row.status,
    });
  }
  await moveOrder(db, row, {
    to: body.status,
    adminUserId: staffId,
    reason: body.reason,
    restock: body.restock ?? false,
  });
  const changed = (await findAdminRow(db, orderNo)) ?? row;
  const sms = body.sendSms
    ? await tellCustomer(body.status, changed, await hotlineOf(db))
    : ('NONE' as const);
  return { order: toRow(changed), sms };
}

/** The green bar of PDF 13: does what is possible and reports the rest. */
export async function bulkOrders(
  db: Db,
  staffId: number,
  body: z.output<typeof BulkOrdersBody>,
): Promise<BulkOrdersResult> {
  const to = body.action === 'confirm' ? 'CONFIRMED' : 'CANCELLED';
  const found = await db.order.findMany({ where: { orderNo: { in: body.orderNos } }, select: ROW });
  const byNo = new Map(found.map((o) => [o.orderNo, o]));
  const changed: SmsOrder[] = [];
  const result: BulkOrdersResult = { done: [], failed: [], smsFailed: [] };
  for (const orderNo of body.orderNos) {
    const row = byNo.get(orderNo);
    if (!row || !canMove(row.status, to)) {
      const reason = row ? 'NOT_POSSIBLE' : 'NOT_FOUND';
      result.failed.push({ orderNo, reason, status: row?.status ?? null });
      continue;
    }
    try {
      await moveOrder(db, row, { to, adminUserId: staffId, reason: body.reason });
    } catch (e) {
      if (!(e instanceof AppError) || e.code !== ErrorCode.CONFLICT) throw e;
      const now = await findAdminRow(db, orderNo);
      result.failed.push({ orderNo, reason: 'JUST_CHANGED', status: now?.status ?? null });
      continue;
    }
    result.done.push(orderNo);
    changed.push(row);
  }
  if (body.sendSms && changed.length > 0) {
    const hotline = await hotlineOf(db);
    await Promise.all(
      changed.map(async (o) => {
        const sms = await tellCustomer(to, o, hotline);
        if (sms === 'FAILED') result.smsFailed.push(o.orderNo ?? '');
      }),
    );
  }
  return result;
}
