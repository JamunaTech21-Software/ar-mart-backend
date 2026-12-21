import type { z } from 'zod';

import type { Prisma, PrismaClient } from '../../generated/prisma/client.js';
import { AppError, conflict, ErrorCode, notFound, validationError } from '../../lib/http/errors.js';
import { logger } from '../../lib/logger.js';
import { toTaka } from '../../lib/money.js';
import { checkoutRepository } from '../checkout/checkout.repository.js';
import { toOrderDto } from '../checkout/checkout.service.js';
import { loadLocations } from '../locations/locations.service.js';
import { cardGateway, RefundRefused } from '../payments/card-gateway.js';
import {
  type AdminOrderPageSchema,
  type AddNoteBody,
  type LogCallBody,
  PLANNED_CALLS,
  type RefundBody,
} from './admin-order-page.schemas.js';
import { canSend, codDue, courierOf } from './couriers.js';
import { nextStatuses, setOrderStatus } from './admin-orders.service.js';
import { toProgress } from './orders.service.js';

/** The order page of the admin panel (PDF 14, plan.md P7-BE-04 and 05). */
type Db = PrismaClient;
type Page = z.infer<typeof AdminOrderPageSchema>;

const noOrder = () => notFound('Order not found');
/** Finished orders whose money must go back. */
const REFUNDABLE = ['CANCELLED', 'RETURNED'] as const;

const EXTRA = {
  receivedAt: true,
  courierCode: true,
  codAmount: true,
  history: {
    orderBy: { id: 'asc' },
    select: {
      id: true,
      status: true,
      kind: true,
      callResult: true,
      note: true,
      createdAt: true,
      adminUser: { select: { id: true, name: true } },
    },
  },
  payments: { where: { status: 'PAID' }, take: 1, select: { intentId: true } },
} satisfies Prisma.OrderSelect;
export type Extra = Prisma.OrderGetPayload<{ select: typeof EXTRA }>;
type LogRow = Extra['history'][number];

/** "Assigned to Sumaiya · call attempt 1 of 3" */
export function callState(history: readonly LogRow[]): Page['calls'] {
  const calls = history.filter((h) => h.kind === 'CALL');
  const last = calls.at(-1);
  return {
    attempts: calls.length,
    planned: PLANNED_CALLS,
    assignedTo: last?.adminUser ?? null,
    lastResult: last?.callResult ?? null,
  };
}

/** The customer's timeline, plus who did each step and why. */
export function staffTimeline(
  timeline: ReturnType<typeof toProgress>['timeline'],
  history: readonly LogRow[],
): Page['timeline'] {
  const steps = history.filter((h) => h.kind === 'STATUS');
  return timeline.map((t) => {
    if (t.at === null) return { ...t, by: null, note: null };
    const row = steps.findLast((h) => h.status === (t.step === 'PLACED' ? 'PENDING' : t.step));
    const name = row?.adminUser?.name ?? null;
    if (t.step === 'PLACED') {
      return { ...t, by: { type: name === null ? 'CUSTOMER' : 'STAFF', name }, note: null };
    }
    return {
      ...t,
      by: { type: name === null ? 'SYSTEM' : 'STAFF', name },
      note: row?.note ?? null,
    };
  });
}

export const internalLog = (history: readonly LogRow[]): Page['log'] =>
  history.flatMap(({ id, kind, createdAt, adminUser, note, callResult }) =>
    kind === 'STATUS'
      ? []
      : [{ id, kind, at: createdAt.toISOString(), by: adminUser, text: note, callResult }],
  );

/** The courier card. */
export function consignmentOf(
  o: Parameters<typeof codDue>[0] &
    Pick<Extra, 'courierCode' | 'codAmount'> & {
      courierName: string | null;
      trackingCode: string | null;
    },
): Page['consignment'] {
  const courier = courierOf(o.courierCode);
  return {
    canCreate: canSend(o.status),
    canEdit: o.status === 'SHIPPED',
    codDue: toTaka(codDue(o)),
    saved:
      o.courierName === null && o.trackingCode === null
        ? null
        : {
            courier: courier?.code ?? null,
            name: courier?.name ?? o.courierName,
            trackingCode: o.trackingCode,
            codAmount: o.codAmount === null ? null : toTaka(o.codAmount),
          },
  };
}

/** GET /admin/orders/:orderNo */
export async function orderPage(db: Db, orderNo: string): Promise<Page> {
  const [row, extra] = await Promise.all([
    checkoutRepository.findByOrderNo(db, orderNo),
    db.order.findUnique({ where: { orderNo }, select: EXTRA }),
  ]);
  if (!row || !extra) throw noOrder();
  const same: Prisma.OrderWhereInput = {
    receivedAt: { not: null },
    OR: [
      { phone: row.phone },
      ...(row.customerId === null ? [] : [{ customerId: row.customerId }]),
    ],
  };
  const [loc, orderCount, delivered] = await Promise.all([
    loadLocations(db),
    db.order.count({ where: same }),
    db.order.aggregate({ where: { ...same, status: 'DELIVERED' }, _sum: { total: true } }),
  ]);
  const progress = toProgress(row);
  const isPaid = row.paymentStatus === 'PAID';
  const refundable = isPaid && REFUNDABLE.some((s) => s === row.status);
  return {
    order: toOrderDto(loc, row),
    receivedAt: (extra.receivedAt ?? row.createdAt).toISOString(),
    unitCount: row.items.reduce((sum, i) => sum + i.quantity, 0),
    nextStatuses: nextStatuses(row.status),
    expectedDeliveryOn: progress.expectedDeliveryOn,
    courier: progress.courier,
    consignment: consignmentOf({ ...row, ...extra }),
    payment: {
      paid: isPaid ? toTaka(row.total) : 0,
      refund: refundable
        ? { amount: toTaka(row.total), via: extra.payments.length > 0 ? 'CARD' : 'HAND' }
        : null,
    },
    customer: {
      id: row.customerId,
      orderCount,
      spent: toTaka(delivered._sum.total ?? 0),
    },
    timeline: staffTimeline(progress.timeline, extra.history),
    calls: callState(extra.history),
    log: internalLog(extra.history),
  };
}

/** POST /admin/orders/:orderNo/notes */
export async function addNote(
  db: Db,
  staffId: number,
  orderNo: string,
  { text }: z.output<typeof AddNoteBody>,
): Promise<Page> {
  const row = await db.order.findUnique({
    where: { orderNo },
    select: { id: true, status: true },
  });
  if (!row) throw noOrder();
  await db.orderStatusHistory.create({
    data: {
      orderId: row.id,
      status: row.status,
      kind: 'NOTE',
      isInternal: true,
      note: text,
      adminUserId: staffId,
    },
  });
  return orderPage(db, orderNo);
}

/** POST /admin/orders/:orderNo/calls — and, if the customer said yes, confirm the order too. */
export async function logCall(
  db: Db,
  staffId: number,
  orderNo: string,
  body: z.output<typeof LogCallBody>,
) {
  await db.$transaction(async (tx) => {
    // Locks the order, so that two staff members can't both log attempt 2.
    const [row] = await tx.$queryRaw<{ id: number; status: string }[]>`
      SELECT id, status FROM orders WHERE orderNo = ${orderNo} FOR UPDATE`;
    if (!row) throw noOrder();
    if (row.status !== 'PENDING') {
      throw conflict('Only an order that waits for confirmation needs a call', {
        status: row.status,
      });
    }
    const attempts = await tx.orderStatusHistory.count({
      where: { orderId: row.id, kind: 'CALL' },
    });
    if (body.attempt !== attempts + 1) {
      throw conflict('Someone else logged a call a moment ago. Please check the order again');
    }
    await tx.orderStatusHistory.create({
      data: {
        orderId: row.id,
        status: 'PENDING',
        kind: 'CALL',
        callResult: body.result,
        isInternal: true,
        note: body.note ?? null,
        adminUserId: staffId,
      },
    });
  });
  const { sms } = body.confirmOrder
    ? await setOrderStatus(db, staffId, orderNo, {
        from: 'PENDING',
        status: 'CONFIRMED',
        sendSms: body.sendSms,
      })
    : { sms: 'NONE' as const };
  return { order: await orderPage(db, orderNo), sms };
}

const gatewayDown = () =>
  new AppError(
    503,
    ErrorCode.SERVICE_UNAVAILABLE,
    'The card system did not answer. Please try again: an order cannot be refunded twice',
  );

/** At Stripe first, then here. If saving fails after that, trying again only saves. */
async function refundCard(orderNo: string, intentId: string): Promise<string | null> {
  const gateway = cardGateway();
  if (!gateway) throw gatewayDown();
  try {
    return await gateway.refund(intentId);
  } catch (e) {
    if (e instanceof RefundRefused) {
      logger.warn({ orderNo, reason: e.message }, 'Refund refused');
      throw conflict(`The card system refused the refund: ${e.message}`);
    }
    logger.error({ err: e, orderNo }, 'Refund not possible');
    throw gatewayDown();
  }
}

/** POST /admin/orders/:orderNo/refund — the whole amount of a cancelled or returned paid order. */
export async function refundOrder(
  db: Db,
  staffId: number,
  orderNo: string,
  body: z.output<typeof RefundBody>,
): Promise<Page> {
  const row = await db.order.findUnique({
    where: { orderNo },
    select: {
      id: true,
      status: true,
      total: true,
      paymentStatus: true,
      payments: { where: { status: 'PAID' }, take: 1, select: { intentId: true } },
    },
  });
  if (!row) throw noOrder();
  if (row.paymentStatus === 'REFUNDED') throw conflict('This order is already refunded');
  // Both are final, so the status cannot change between this check and the refund.
  if (!REFUNDABLE.some((s) => s === row.status)) {
    throw conflict('Cancel the order, or mark it as returned, before you refund it');
  }
  if (row.paymentStatus !== 'PAID') throw conflict('This order was not paid');
  if (body.amount !== toTaka(row.total)) {
    throw conflict(`The amount to refund is ৳${String(toTaka(row.total))}`);
  }
  const intentId = row.payments[0]?.intentId;
  if (intentId === undefined && !body.byHand) {
    throw validationError([
      {
        location: 'body',
        path: 'byHand',
        message: 'This order was not paid by card here: give the money back by hand and record it',
      },
    ]);
  }
  const viaCard = intentId !== undefined && !body.byHand;
  const refundId = viaCard ? await refundCard(orderNo, intentId) : null;

  const saved = await db.$transaction(async (tx) => {
    const done = await tx.order.updateMany({
      where: { id: row.id, paymentStatus: 'PAID' },
      data: { paymentStatus: 'REFUNDED' },
    });
    if (done.count === 0) return false;
    if (intentId !== undefined) {
      await tx.payment.update({ where: { intentId }, data: { status: 'REFUNDED', refundId } });
    }
    await tx.orderStatusHistory.create({
      data: {
        orderId: row.id,
        status: row.status,
        kind: 'REFUND',
        isInternal: true,
        note: body.note ?? (viaCard ? 'To the card' : null),
        adminUserId: staffId,
      },
    });
    return true;
  });
  if (!saved) throw conflict('This order is already refunded');
  logger.info({ orderNo, byStaffId: staffId, viaCard, refundId }, 'Order refunded');
  return orderPage(db, orderNo);
}
