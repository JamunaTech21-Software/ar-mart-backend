import type { Request, Response } from 'express';

import type { PrismaClient } from '../../generated/prisma/client.js';
import { conflict, notFound } from '../../lib/http/errors.js';
import { logger } from '../../lib/logger.js';
import { toTaka } from '../../lib/money.js';
import { refillCart } from '../cart/cart.service.js';
import { checkoutRepository, type OrderRow } from '../checkout/checkout.repository.js';
import { hashConfirmationToken, toOrderDto } from '../checkout/checkout.service.js';
import { getStoreInfo } from '../content/store-info.service.js';
import { loadLocations } from '../locations/locations.service.js';
import {
  buildTimeline,
  canMove,
  expectedDeliveryOn,
  ORDER_FILTERS,
  receivedAt,
} from './order-progress.js';
import { renderInvoice } from './invoice.js';
import { ordersRepository as repo } from './orders.repository.js';
import type {
  ChangeStatusInput,
  OrderListItemDto,
  OrderProgressDto,
  OrderStatsDto,
  ReorderDto,
  TrackedOrderDto,
} from './orders.schemas.js';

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

/** GET /orders/:orderNo/invoice: the printable page, for whoever may open the confirmation. */
export async function orderInvoice(
  db: Db,
  orderNo: string,
  who: Parameters<typeof orderConfirmation>[2],
): Promise<string> {
  const { order, progress } = await orderConfirmation(db, orderNo, who);
  if (order.status === 'AWAITING_PAYMENT') {
    throw conflict('The invoice is ready once this order is paid');
  }
  return renderInvoice(order, progress.receivedAt, await getStoreInfo(db));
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

/** GET /me/orders: the PDF 09 table. */
export async function myOrders(
  db: Db,
  customerId: number,
  q: { filter: keyof typeof ORDER_FILTERS; page: number; limit: number },
): Promise<{ orders: OrderListItemDto[]; total: number }> {
  const { rows, total } = await repo.list(db, customerId, ORDER_FILTERS[q.filter], q.page, q.limit);
  const orders = rows.map((o) => ({
    orderNo: o.orderNo ?? '',
    status: o.status,
    paymentStatus: o.paymentStatus,
    paymentMethod: o.paymentMethod,
    createdAt: o.createdAt.toISOString(),
    total: toTaka(o.total),
    itemCount: o._count.items,
  }));
  return { orders, total };
}

/** GET /me/orders/stats: the three cards on PDF 09. */
export async function myOrderStats(db: Db, customerId: number): Promise<OrderStatsDto> {
  const [counts, saved] = await Promise.all([
    repo.countByStatus(db, customerId),
    repo.saved(db, customerId, ['PENDING', 'CONFIRMED', 'PACKED', 'SHIPPED', 'DELIVERED']),
  ]);
  const ongoing: readonly string[] = ORDER_FILTERS.ongoing;
  const sum = (list: typeof counts) => list.reduce((n, c) => n + c.count, 0);
  return {
    totalOrders: sum(counts),
    ongoingOrders: sum(counts.filter((c) => ongoing.includes(c.status))),
    totalSaved: toTaka(saved),
  };
}

/** POST /me/orders/:orderNo/reorder: "Order again" (PDF 09). Any of the customer's own orders. */
export async function reorder(
  db: Db,
  req: Request,
  res: Response,
  orderNo: string,
): Promise<ReorderDto> {
  const row = await checkoutRepository.findByOrderNo(db, orderNo);
  if (!row || req.customerId === undefined || row.customerId !== req.customerId) throw noOrder();
  const { cart, results } = await refillCart(db, req, res, row.items);
  return {
    addedCount: results.filter((r) => r.quantity > 0).length,
    problems: row.items.flatMap((i, n) => {
      const r = results[n];
      if (!r?.problem) return [];
      return [
        {
          nameBn: i.productNameBn,
          nameEn: i.productNameEn,
          variantLabelBn: i.variantLabelBn,
          variantLabelEn: i.variantLabelEn,
          reason: r.problem,
          quantity: r.quantity,
        },
      ];
    }),
    cart,
  };
}

export interface Move {
  to: ChangeStatusInput['status'];
  courierName?: string | null | undefined;
  trackingCode?: string | null | undefined;
  courierCode?: string | null;
  /** Poisha. */
  codAmount?: number | null;
  /** The staff member who does it; null for the test tool. */
  adminUserId: number | null;
  /** Why (cancelled, returned): staff only. */
  reason?: string | null | undefined;
  /** RETURNED only: put the items back into stock. */
  restock?: boolean;
}
type Movable = Pick<OrderRow, 'id' | 'orderNo' | 'status' | 'paymentMethod' | 'paymentStatus'>;

/**
 * The one way an order changes its status by hand: forward only, cancel before the courier has the
 * parcel, return after that. Throws 409 if that is not possible or someone else was faster.
 */
export async function moveOrder(db: Db, row: Movable, move: Move): Promise<void> {
  if (!canMove(row.status, move.to)) {
    throw conflict(`An order that is ${row.status} cannot become ${move.to}`);
  }
  const cashCollected = move.to === 'DELIVERED' && row.paymentMethod === 'COD';
  const moved = await repo.changeStatus(db, {
    orderId: row.id,
    from: row.status,
    to: move.to,
    adminUserId: move.adminUserId,
    reason: move.reason ?? null,
    restock: move.restock ?? false,
    ...(cashCollected ? { paymentStatus: 'PAID' } : {}),
    ...(move.to === 'SHIPPED'
      ? {
          courierName: move.courierName ?? null,
          trackingCode: move.trackingCode ?? null,
          courierCode: move.courierCode ?? null,
          codAmount: move.codAmount ?? null,
        }
      : {}),
  });
  if (!moved) throw conflict('This order was changed a moment ago. Please try again');
  const { orderNo } = row;
  logger.info(
    { orderNo, from: row.status, to: move.to, byStaffId: move.adminUserId },
    'Order status changed',
  );
  if (move.to === 'CANCELLED' && row.paymentStatus === 'PAID') {
    logger.warn({ orderNo }, 'Cancelled order was already paid: refund it');
  }
}

/** The test tool: POST /dev/orders/:orderNo/status. */
export async function changeOrderStatus(db: Db, orderNo: string, input: ChangeStatusInput) {
  const row = await checkoutRepository.findByOrderNo(db, orderNo);
  if (!row) throw noOrder();
  await moveOrder(db, row, { ...input, to: input.status, adminUserId: null });
  return orderDetail(db, (await checkoutRepository.findByOrderNo(db, orderNo)) ?? row);
}
