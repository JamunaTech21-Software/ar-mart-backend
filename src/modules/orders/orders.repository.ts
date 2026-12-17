import type { OrderStatus, PaymentStatus, PrismaClient } from '../../generated/prisma/client.js';
import { giveBack } from './give-back.js';

/** Database work for status changes, kept apart so tests can replace it. */
export interface StatusChange {
  orderId: number;
  from: OrderStatus;
  to: OrderStatus;
  paymentStatus?: PaymentStatus;
  courierName?: string | null;
  trackingCode?: string | null;
}

export const ordersRepository = {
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
