import type { z } from 'zod';

import type { OrderStatus, PrismaClient } from '../../generated/prisma/client.js';
import { AppError, conflict, ErrorCode, notFound } from '../../lib/http/errors.js';
import { logger } from '../../lib/logger.js';
import { toPoisha, toTaka } from '../../lib/money.js';
import { orderPage } from './admin-order-page.service.js';
import { type AdminRow, findAdminRow, hotlineOf } from './admin-orders.service.js';
import type {
  BulkConsignmentsBody,
  BulkConsignmentsResult,
  CreateConsignmentBody,
  EditConsignmentBody,
} from './consignments.schemas.js';
import { canSend, codDue, COURIERS } from './couriers.js';
import { tellCustomer } from './order-sms.js';
import { ordersRepository as repo, TrackingCodeTaken } from './orders.repository.js';
import { moveOrder } from './orders.service.js';

/** Parcels for the courier, one order (PDF 14) or many (PDF 13). plan.md P7-BE-06. */
type Db = PrismaClient;
type Parcel = z.output<typeof EditConsignmentBody>;
type Problem = Omit<BulkConsignmentsResult['failed'][number], 'orderNo'>;

/** GET /admin/couriers */
export const listCouriers = () =>
  Object.values(COURIERS).map(({ code, name, needsTrackingCode }) => ({
    code,
    name,
    needsTrackingCode,
  }));

const saved = (p: Parcel) => ({
  courierCode: p.courier,
  courierName: COURIERS[p.courier].publicName,
  trackingCode: p.trackingCode ?? null,
  codAmount: toPoisha(p.codAmount),
});

/** For staff in the timeline and the log: "Pathao · CN-88213 · COD ৳798" */
const describeParcel = (p: Parcel) =>
  [COURIERS[p.courier].name, p.trackingCode, `COD ৳${String(p.codAmount)}`]
    .filter((x) => x !== undefined)
    .join(' · ');

function whyNot(status: OrderStatus): Problem | null {
  if (canSend(status)) return null;
  switch (status) {
    case 'PENDING':
      return { reason: 'NOT_CONFIRMED', message: 'Confirm this order first', status };
    case 'SHIPPED':
    case 'DELIVERED':
    case 'RETURNED':
      return { reason: 'ALREADY_SENT', message: 'This order has already been sent', status };
    default:
      return {
        reason: 'NOT_POSSIBLE',
        message: `An order that is ${status} cannot be sent`,
        status,
      };
  }
}

const tooHigh = (row: AdminRow, codAmount: number): Problem | null => {
  const due = codDue(row);
  if (toPoisha(codAmount) <= due) return null;
  const message =
    due === 0
      ? 'This order is already paid: the COD amount must be 0'
      : `The COD amount can be at most ৳${String(toTaka(due))}`;
  return { reason: 'COD_TOO_HIGH', message, status: row.status };
};

async function codeUsed(db: Db, p: Parcel, status: OrderStatus): Promise<Problem> {
  const other = await db.order.findFirst({
    where: { courierCode: p.courier, trackingCode: p.trackingCode ?? null },
    select: { orderNo: true },
  });
  return {
    reason: 'CODE_USED',
    message: `This tracking code already belongs to ${other?.orderNo ?? 'another order'}`,
    status,
  };
}

/**
 * Saves the parcel and moves the order to SHIPPED in one step, so an order can never get two.
 * Null = done.
 */
async function send(
  db: Db,
  staffId: number,
  row: AdminRow | null | undefined,
  parcel: Parcel,
): Promise<Problem | null> {
  if (!row) return { reason: 'NOT_FOUND', message: 'Order not found', status: null };
  const problem = whyNot(row.status) ?? tooHigh(row, parcel.codAmount);
  if (problem) return problem;
  try {
    await moveOrder(db, row, {
      to: 'SHIPPED',
      adminUserId: staffId,
      reason: describeParcel(parcel),
      ...saved(parcel),
    });
    return null;
  } catch (e) {
    if (e instanceof TrackingCodeTaken) return codeUsed(db, parcel, row.status);
    if (!(e instanceof AppError) || e.code !== ErrorCode.CONFLICT) throw e;
    const now = await findAdminRow(db, row.orderNo ?? '');
    return {
      reason: 'JUST_CHANGED',
      message: 'Someone else changed this order a moment ago',
      status: now?.status ?? null,
    };
  }
}

function refuse({ reason, message, status }: Problem): never {
  if (reason === 'NOT_FOUND') throw notFound(message);
  throw conflict(message, { reason, status });
}

/** POST /admin/orders/:orderNo/consignment */
export async function createConsignment(
  db: Db,
  staffId: number,
  orderNo: string,
  { sendSms, ...parcel }: z.output<typeof CreateConsignmentBody>,
) {
  const problem = await send(db, staffId, await findAdminRow(db, orderNo), parcel);
  if (problem) refuse(problem);
  const sent = sendSms ? await findAdminRow(db, orderNo) : null;
  const sms = sent ? await tellCustomer('SHIPPED', sent, await hotlineOf(db)) : ('NONE' as const);
  return { order: await orderPage(db, orderNo), sms };
}

/** PATCH /admin/orders/:orderNo/consignment — also adds the courier to an order shipped without. */
export async function editConsignment(
  db: Db,
  staffId: number,
  orderNo: string,
  parcel: z.output<typeof EditConsignmentBody>,
) {
  const row = await findAdminRow(db, orderNo);
  if (!row) throw notFound('Order not found');
  const notNow = () =>
    conflict('The parcel can only be changed while the courier has it', { status: row.status });
  if (row.status !== 'SHIPPED') throw notNow();
  const problem = tooHigh(row, parcel.codAmount);
  if (problem) refuse(problem);
  const next = saved(parcel);
  const same =
    row.courierCode === next.courierCode &&
    row.trackingCode === next.trackingCode &&
    row.codAmount === next.codAmount;
  if (!same) {
    let changed: boolean;
    try {
      changed = await repo.changeParcel(db, row.id, staffId, next, describeParcel(parcel));
    } catch (e) {
      if (e instanceof TrackingCodeTaken) refuse(await codeUsed(db, parcel, row.status));
      throw e;
    }
    if (!changed) throw conflict('This order was changed a moment ago. Please try again');
    logger.info({ orderNo, byStaffId: staffId }, 'Consignment changed');
  }
  return orderPage(db, orderNo);
}

/** POST /admin/orders/consignments: sends what is possible and reports the rest. */
export async function createConsignments(
  db: Db,
  staffId: number,
  body: z.output<typeof BulkConsignmentsBody>,
): Promise<BulkConsignmentsResult> {
  const result: BulkConsignmentsResult = { done: [], failed: [], smsFailed: [] };
  for (const { orderNo, ...parcel } of body.orders) {
    const row = await findAdminRow(db, orderNo);
    const problem = await send(db, staffId, row, { courier: body.courier, ...parcel });
    if (problem) result.failed.push({ orderNo, ...problem });
    else result.done.push(orderNo);
  }
  if (body.sendSms && result.done.length > 0) {
    const hotline = await hotlineOf(db);
    await Promise.all(
      result.done.map(async (orderNo) => {
        const row = await findAdminRow(db, orderNo);
        const sms = row ? await tellCustomer('SHIPPED', row, hotline) : 'FAILED';
        if (sms === 'FAILED') result.smsFailed.push(orderNo);
      }),
    );
  }
  return result;
}
