import type { Prisma, PrismaClient } from '../../generated/prisma/client.js';
import { notifyNewOrder } from '../admin/notifications.events.js';
import { giveBack } from '../orders/give-back.js';

/**
 * Database work for card payments, kept apart so tests can replace it.
 *
 * Every transaction changes the order row first (a conditional update), which also locks it: the
 * webhook, the customer's "Try again" and the expiry job can run at the same moment, and exactly
 * one of them moves the order on.
 */
type Db = PrismaClient;
type Tx = Prisma.TransactionClient;

export interface PaidOrder {
  orderNo: string | null;
  phone: string;
  total: number;
}
export type PaidResult =
  | { result: 'PAID' | 'PAID_AFTER_CANCEL' | 'AMOUNT_MISMATCH'; order: PaidOrder }
  | { result: 'ALREADY' | 'DUPLICATE' | 'UNKNOWN' };

export interface IntentRef {
  intentId: string;
  checkoutId: string;
  amount: number;
  currency: string;
}
export interface EventRef {
  id: string;
  type: string;
}

class DuplicateEvent extends Error {}
class UnknownIntent extends Error {}

/** Each webhook event is handled once: its id is stored in the same transaction as its effect. */
async function once(tx: Tx, event: EventRef | null): Promise<void> {
  if (!event) return;
  try {
    await tx.paymentEvent.create({ data: { id: event.id, type: event.type } });
  } catch (e) {
    if ((e as { code?: unknown } | null)?.code === 'P2002') throw new DuplicateEvent();
    throw e;
  }
}

export const paymentsRepository = {
  intentIds: async (db: Db, orderId: number): Promise<string[]> =>
    (
      await db.payment.findMany({
        where: { orderId },
        orderBy: { id: 'desc' },
        select: { intentId: true },
      })
    ).map((p) => p.intentId),

  /** Stores the intent of an order that still waits for payment; false if it no longer does. */
  saveIntent: (db: Db, orderId: number, intentId: string, amount: number): Promise<boolean> =>
    db.$transaction(async (tx) => {
      const waiting = await tx.order.updateMany({
        where: { id: orderId, status: 'AWAITING_PAYMENT' },
        data: { updatedAt: new Date() },
      });
      if (waiting.count === 0) return false;
      await tx.payment.upsert({
        where: { intentId },
        create: { orderId, provider: 'STRIPE', intentId, amount },
        update: {},
      });
      return true;
    }),

  /** The card was charged: order AWAITING_PAYMENT → PENDING, payment PAID. */
  markPaid: async (db: Db, intent: IntentRef, event: EventRef | null): Promise<PaidResult> => {
    try {
      return await db.$transaction(async (tx): Promise<PaidResult> => {
        await once(tx, event);
        const order = await tx.order.findUnique({
          where: { checkoutId: intent.checkoutId },
          select: { id: true, orderNo: true, phone: true, total: true },
        });
        if (!order) return { result: 'UNKNOWN' };
        if (intent.currency !== 'bdt' || intent.amount !== order.total) {
          return { result: 'AMOUNT_MISMATCH', order };
        }
        const paid = await tx.order.updateMany({
          where: { id: order.id, status: 'AWAITING_PAYMENT' },
          data: {
            status: 'PENDING',
            paymentStatus: 'PAID',
            paymentDueAt: null,
            receivedAt: new Date(),
          },
        });
        // Cancelled first, then paid after all: keep the money on record for a refund.
        const late =
          paid.count === 0
            ? await tx.order.updateMany({
                where: { id: order.id, status: 'CANCELLED', paymentStatus: { not: 'PAID' } },
                data: { paymentStatus: 'PAID', receivedAt: new Date() }, // now staff see it
              })
            : { count: 0 };
        if (paid.count === 0 && late.count === 0) return { result: 'ALREADY' };
        await tx.payment.upsert({
          where: { intentId: intent.intentId },
          create: {
            orderId: order.id,
            provider: 'STRIPE',
            intentId: intent.intentId,
            amount: intent.amount,
            status: 'PAID',
          },
          update: { status: 'PAID' },
        });
        await tx.orderStatusHistory.create({
          data: paid.count
            ? { orderId: order.id, status: 'PENDING', note: 'Paid by card' }
            : {
                orderId: order.id,
                status: 'CANCELLED',
                note: 'Card payment arrived after the order was cancelled: refund it',
                isInternal: true,
                kind: 'NOTE',
              },
        });
        if (paid.count) await notifyNewOrder(tx, order.id);
        return { result: paid.count ? 'PAID' : 'PAID_AFTER_CANCEL', order };
      });
    } catch (e) {
      if (e instanceof DuplicateEvent) return { result: 'DUPLICATE' };
      throw e;
    }
  },

  /** The bank sent a refund back: the order is "paid" again, so staff can refund it another way. */
  refundFailed: async (db: Db, intentId: string, event: EventRef): Promise<string | null> => {
    const payment = await db.payment.findUnique({ where: { intentId }, select: { orderId: true } });
    if (!payment) return null;
    try {
      return await db.$transaction(async (tx) => {
        await once(tx, event);
        const back = await tx.order.updateMany({
          where: { id: payment.orderId, paymentStatus: 'REFUNDED' },
          data: { paymentStatus: 'PAID' },
        });
        if (back.count === 0) return null;
        await tx.payment.update({ where: { intentId }, data: { status: 'PAID', refundId: null } });
        const order = await tx.order.findUniqueOrThrow({
          where: { id: payment.orderId },
          select: { orderNo: true, status: true },
        });
        await tx.orderStatusHistory.create({
          data: {
            orderId: payment.orderId,
            status: order.status,
            kind: 'REFUND_FAILED',
            isInternal: true,
          },
        });
        return order.orderNo;
      });
    } catch (e) {
      if (e instanceof DuplicateEvent) return null;
      throw e;
    }
  },

  /** The card was declined: the order keeps waiting, so the customer can try again. */
  markFailed: async (db: Db, intent: IntentRef, event: EventRef | null): Promise<void> => {
    try {
      await db.$transaction(async (tx) => {
        await once(tx, event);
        const waiting = await tx.order.updateMany({
          where: { checkoutId: intent.checkoutId, status: 'AWAITING_PAYMENT' },
          data: { paymentStatus: 'FAILED' },
        });
        if (waiting.count === 0) return;
        await tx.payment.updateMany({
          where: { intentId: intent.intentId, status: 'UNPAID' },
          data: { status: 'FAILED' },
        });
      });
    } catch (e) {
      if (!(e instanceof DuplicateEvent)) throw e;
    }
  },

  orderIdByCheckoutId: async (db: Db, checkoutId: string): Promise<number | null> =>
    (await db.order.findUnique({ where: { checkoutId }, select: { id: true } }))?.id ?? null,

  /** Card orders whose time to pay is over. */
  overdue: (db: Db, now: Date): Promise<{ id: number; orderNo: string | null }[]> =>
    db.order.findMany({
      where: { status: 'AWAITING_PAYMENT', paymentDueAt: { lt: now } },
      orderBy: { paymentDueAt: 'asc' },
      take: 100,
      select: { id: true, orderNo: true },
    }),

  /**
   * Cancels an unpaid order and gives back its stock, flash-sale units and coupon use.
   * `canceledIntents`: the intents known to be cancelled at the gateway. If the order has another
   * one (created a moment ago), nothing changes and the next run handles it. False = not cancelled.
   */
  cancelUnpaid: async (db: Db, orderId: number, canceledIntents: string[]): Promise<boolean> => {
    try {
      return await db.$transaction(async (tx) => {
        const cancelled = await tx.order.updateMany({
          where: { id: orderId, status: 'AWAITING_PAYMENT' },
          data: { status: 'CANCELLED', paymentDueAt: null },
        });
        if (cancelled.count === 0) return false;
        const other = await tx.payment.findFirst({
          where: { orderId, intentId: { notIn: canceledIntents } },
          select: { id: true },
        });
        if (other) throw new UnknownIntent();
        await giveBack(tx, orderId);
        await tx.orderStatusHistory.create({
          data: { orderId, status: 'CANCELLED', note: 'Cancelled: not paid in time' },
        });
        return true;
      });
    } catch (e) {
      if (e instanceof UnknownIntent) return false;
      throw e;
    }
  },
};
export type PaymentsRepository = typeof paymentsRepository;
