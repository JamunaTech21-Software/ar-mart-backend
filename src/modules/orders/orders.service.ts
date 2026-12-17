import type { PrismaClient } from '../../generated/prisma/client.js';
import { conflict, notFound } from '../../lib/http/errors.js';
import { logger } from '../../lib/logger.js';
import { checkoutRepository, type OrderRow } from '../checkout/checkout.repository.js';
import { hashConfirmationToken, toOrderDto } from '../checkout/checkout.service.js';
import { loadLocations } from '../locations/locations.service.js';
import { buildTimeline, canMove, expectedDeliveryOn, receivedAt } from './order-progress.js';
import { ordersRepository as repo } from './orders.repository.js';
import type { ChangeStatusInput, OrderProgressDto, TrackedOrderDto } from './orders.schemas.js';

type Db = PrismaClient;

/** The same answer for "does not exist" and "not yours", so order numbers can't be tested. */
const noOrder = () => notFound('Order not found');

export function toProgress(o: OrderRow): OrderProgressDto {
  return {
    receivedAt: receivedAt(o.createdAt, o.history).toISOString(),
    expectedDeliveryOn: expectedDeliveryOn({
      ...o,
      hasPreorder: o.items.some((i) => i.isPreorder),
    }),
    courier:
      o.courierName === null && o.trackingCode === null
        ? null
        : { name: o.courierName, trackingCode: o.trackingCode },
    timeline: buildTimeline(o.status, o.createdAt, o.history).map((s) => ({
      ...s,
      at: s.at?.toISOString() ?? null,
    })),
  };
}

async function orderDetail(db: Db, row: OrderRow) {
  return { order: toOrderDto(await loadLocations(db), row), progress: toProgress(row) };
}

/** GET /orders/:orderNo/confirmation: the browser that placed it, or the customer who owns it. */
export async function orderConfirmation(
  db: Db,
  orderNo: string,
  who: { token: string | undefined; customerId: number | undefined },
) {
  const row = await checkoutRepository.findByOrderNo(db, orderNo);
  const placedHere =
    who.token !== undefined && row?.confirmationTokenHash === hashConfirmationToken(who.token);
  const owner = who.customerId !== undefined && row?.customerId === who.customerId;
  if (!row || !(placedHere || owner)) throw noOrder();
  return orderDetail(db, row);
}

/** POST /orders/track: anyone who knows the order number and its phone number. No personal data. */
export async function trackOrder(db: Db, orderNo: string, phone: string): Promise<TrackedOrderDto> {
  const row = await checkoutRepository.findByOrderNo(db, orderNo);
  if (row?.phone !== phone) {
    throw notFound('We could not find this order. Please check the order number and phone number');
  }
  const { order, progress } = await orderDetail(db, row);
  return {
    order: {
      orderNo: order.orderNo,
      status: order.status,
      paymentStatus: order.paymentStatus,
      paymentMethod: order.paymentMethod,
      createdAt: order.createdAt,
      items: order.items,
      subtotal: order.subtotal,
      discount: order.discount,
      deliveryCharge: order.deliveryCharge,
      total: order.total,
    },
    progress,
  };
}

/** Moves an order to its next status (the test tool now, the admin in Phase 7). */
export async function changeOrderStatus(db: Db, orderNo: string, input: ChangeStatusInput) {
  const row = await checkoutRepository.findByOrderNo(db, orderNo);
  if (!row) throw noOrder();
  if (!canMove(row.status, input.status)) {
    throw conflict(`An order that is ${row.status} cannot become ${input.status}`);
  }
  const cashCollected = input.status === 'DELIVERED' && row.paymentMethod === 'COD';
  const moved = await repo.changeStatus(db, {
    orderId: row.id,
    from: row.status,
    to: input.status,
    ...(cashCollected ? { paymentStatus: 'PAID' } : {}),
    ...(input.status === 'SHIPPED'
      ? { courierName: input.courierName ?? null, trackingCode: input.trackingCode ?? null }
      : {}),
  });
  if (!moved) throw conflict('This order was changed a moment ago. Please try again');
  logger.info({ orderNo, from: row.status, to: input.status }, 'Order status changed');
  if (input.status === 'CANCELLED' && row.paymentStatus === 'PAID') {
    logger.warn({ orderNo }, 'Cancelled order was already paid: refund it');
  }
  return orderDetail(db, (await checkoutRepository.findByOrderNo(db, orderNo)) ?? row);
}
