import type {
  OrderStatus,
  PaymentMethod,
  PaymentStatus,
  PrismaClient,
} from '../../generated/prisma/client.js';
import { giveBack, restock } from './give-back.js';

/** Database work for order lists and status changes, kept apart so tests can replace it. */
export interface StatusChange {
  orderId: number;
  from: OrderStatus;
  to: OrderStatus;
  paymentStatus?: PaymentStatus;
  courierName?: string | null;
  trackingCode?: string | null;
  courierCode?: string | null;
  codAmount?: number | null;
  /** The staff member who does it, and why (staff only). */
  adminUserId?: number | null;
  reason?: string | null;
  /** Only for RETURNED: put the items back into stock. */
  restock?: boolean;
}

export interface ParcelData {
  courierCode: string;
  courierName: string;
  trackingCode: string | null;
  codAmount: number;
}

/** Another order already has this code of this courier. */
export class TrackingCodeTaken extends Error {}
/** The only unique fields these updates touch are courier and tracking code. */
function codeTaken(e: unknown): never {
  if ((e as { code?: unknown } | null)?.code === 'P2002') throw new TrackingCodeTaken();
  throw e;
}

export interface OrderListRow {
  orderNo: string | null;
  status: OrderStatus;
  paymentStatus: PaymentStatus;
  paymentMethod: PaymentMethod;
  createdAt: Date;
  total: number;
  _count: { items: number };
}

export const ordersRepository = {
  /** One page of a customer's orders, newest first; `statuses` null = all. */
  list: async (
    db: PrismaClient,
    customerId: number,
    statuses: readonly OrderStatus[] | null,
    page: number,
    limit: number,
  ): Promise<{ rows: OrderListRow[]; total: number }> => {
    const where = { customerId, ...(statuses ? { status: { in: [...statuses] } } : {}) };
    const [rows, total] = await Promise.all([
      db.order.findMany({
        where,
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        skip: (page - 1) * limit,
        take: limit,
        select: {
          orderNo: true,
          status: true,
          paymentStatus: true,
          paymentMethod: true,
          createdAt: true,
          total: true,
          _count: { select: { items: true } },
        },
      }),
      db.order.count({ where }),
    ]);
    return { rows, total };
  },

  countByStatus: async (
    db: PrismaClient,
    customerId: number,
  ): Promise<{ status: OrderStatus; count: number }[]> =>
    (await db.order.groupBy({ by: ['status'], where: { customerId }, _count: true })).map((g) => ({
      status: g.status,
      count: g._count,
    })),

  /** Poisha saved on these orders: coupon discounts plus struck-through price − price paid. */
  saved: async (
    db: PrismaClient,
    customerId: number,
    statuses: readonly OrderStatus[],
  ): Promise<number> => {
    const order = { customerId, status: { in: [...statuses] } };
    const [coupons, items] = await Promise.all([
      db.order.aggregate({ where: order, _sum: { discount: true } }),
      db.orderItem.findMany({
        where: { order, compareAtPrice: { not: null } },
        select: { unitPrice: true, compareAtPrice: true, quantity: true },
      }),
    ]);
    return items.reduce(
      (sum, i) => sum + Math.max((i.compareAtPrice ?? 0) - i.unitPrice, 0) * i.quantity,
      coupons._sum.discount ?? 0,
    );
  },

  /**
   * Moves the order on and writes its history; a cancelled order gives back what it took. False =
   * the order is no longer in `from` (changed by somebody else a moment ago): nothing is written.
   */
  changeStatus: (db: PrismaClient, c: StatusChange): Promise<boolean> =>
    db.$transaction(async (tx) => {
      const moved = await tx.order
        .updateMany({
          where: { id: c.orderId, status: c.from },
          data: {
            status: c.to,
            ...(c.paymentStatus === undefined ? {} : { paymentStatus: c.paymentStatus }),
            ...(c.courierName === undefined ? {} : { courierName: c.courierName }),
            ...(c.trackingCode === undefined ? {} : { trackingCode: c.trackingCode }),
            ...(c.courierCode === undefined ? {} : { courierCode: c.courierCode }),
            ...(c.codAmount === undefined ? {} : { codAmount: c.codAmount }),
          },
        })
        .catch(codeTaken);
      if (moved.count === 0) return false;
      if (c.to === 'CANCELLED') await giveBack(tx, c.orderId);
      await tx.orderStatusHistory.create({
        data: {
          orderId: c.orderId,
          status: c.to,
          adminUserId: c.adminUserId ?? null,
          note: c.reason ?? null,
        },
      });
      if (c.to === 'RETURNED' && c.restock) {
        await restock(tx, c.orderId);
        await tx.orderStatusHistory.create({
          data: {
            orderId: c.orderId,
            status: c.to,
            kind: 'RESTOCK',
            isInternal: true,
            adminUserId: c.adminUserId ?? null,
          },
        });
      }
      return true;
    }),

  /** Corrects the parcel of a shipped order and logs it. False = it is no longer SHIPPED. */
  changeParcel: (
    db: PrismaClient,
    orderId: number,
    adminUserId: number,
    parcel: ParcelData,
    note: string,
  ): Promise<boolean> =>
    db.$transaction(async (tx) => {
      const changed = await tx.order
        .updateMany({ where: { id: orderId, status: 'SHIPPED' }, data: parcel })
        .catch(codeTaken);
      if (changed.count === 0) return false;
      await tx.orderStatusHistory.create({
        data: { orderId, status: 'SHIPPED', kind: 'COURIER', isInternal: true, note, adminUserId },
      });
      return true;
    }),
};
export type OrdersRepository = typeof ordersRepository;
