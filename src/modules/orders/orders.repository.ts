import type {
  OrderStatus,
  PaymentMethod,
  PaymentStatus,
  PrismaClient,
} from '../../generated/prisma/client.js';
import { giveBack } from './give-back.js';

/** Database work for order lists and status changes, kept apart so tests can replace it. */
export interface StatusChange {
  orderId: number;
  from: OrderStatus;
  to: OrderStatus;
  paymentStatus?: PaymentStatus;
  courierName?: string | null;
  trackingCode?: string | null;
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
      const moved = await tx.order.updateMany({
        where: { id: c.orderId, status: c.from },
        data: {
          status: c.to,
          ...(c.paymentStatus === undefined ? {} : { paymentStatus: c.paymentStatus }),
          ...(c.courierName === undefined ? {} : { courierName: c.courierName }),
          ...(c.trackingCode === undefined ? {} : { trackingCode: c.trackingCode }),
        },
      });
      if (moved.count === 0) return false;
      if (c.to === 'CANCELLED') await giveBack(tx, c.orderId);
      await tx.orderStatusHistory.create({ data: { orderId: c.orderId, status: c.to } });
      return true;
    }),
};
export type OrdersRepository = typeof ordersRepository;
