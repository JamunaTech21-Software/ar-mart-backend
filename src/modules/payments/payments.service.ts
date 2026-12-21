import type { PrismaClient } from '../../generated/prisma/client.js';
import { AppError, badRequest, ErrorCode } from '../../lib/http/errors.js';
import { logger } from '../../lib/logger.js';
import { toTaka } from '../../lib/money.js';
import { sendSms } from '../messaging/sms.service.js';
import { type CardEvent, cardGateway, type CardIntent } from './card-gateway.js';
import { type EventRef, paymentsRepository as repo } from './payments.repository.js';
import type { PaymentDto } from './payments.schemas.js';

type Db = PrismaClient;

/** Stripe refuses very small charges (about US$0.50), so card orders start at ৳100. */
export const MIN_CARD_TOTAL = 10_000;

const unavailable = () =>
  new AppError(
    503,
    ErrorCode.SERVICE_UNAVAILABLE,
    'Card payment is not available right now. Please try again in a moment',
  );
export const paymentExpired = () =>
  new AppError(
    409,
    ErrorCode.PAYMENT_EXPIRED,
    'This order was cancelled because it was not paid in time. Please order again',
  );

export interface AwaitingOrder {
  id: number;
  orderNo: string | null;
  checkoutId: string;
  total: number;
  paymentDueAt: Date | null;
}

/** Records a paid card and tells the customer (once, however many times Stripe reports it). */
async function settle(db: Db, intent: CardIntent, event: EventRef | null): Promise<void> {
  if (intent.checkoutId === null) return;
  const paid = await repo.markPaid(
    db,
    {
      intentId: intent.id,
      checkoutId: intent.checkoutId,
      amount: intent.amount,
      currency: intent.currency,
    },
    event,
  );
  const log = { intentId: intent.id, amount: intent.amount, currency: intent.currency };
  switch (paid.result) {
    case 'PAID':
      logger.info({ orderNo: paid.order.orderNo, ...log }, 'Card payment received');
      try {
        await sendSms(
          paid.order.phone,
          `AR Mart: payment received, your order ${paid.order.orderNo ?? ''} is placed. Total ৳${String(toTaka(paid.order.total))}.`,
        );
      } catch (e) {
        logger.warn({ err: e, orderNo: paid.order.orderNo }, 'Order SMS not sent');
      }
      break;
    case 'PAID_AFTER_CANCEL':
      logger.error({ orderNo: paid.order.orderNo, ...log }, 'Cancelled order was paid: refund it');
      break;
    case 'AMOUNT_MISMATCH':
      logger.error(
        { orderNo: paid.order.orderNo, total: paid.order.total, ...log },
        'Card payment does not match the order total: check it in Stripe',
      );
      break;
    case 'UNKNOWN':
      // Normal when several servers share one Stripe test account.
      logger.warn(log, 'Card payment for an order that is not in this database');
      break;
    default:
  }
}

/**
 * The payment an AWAITING_PAYMENT order needs: creates its intent or finds it again ("Try again"
 * uses the same one, so an order can never be charged twice). `null` = it is already paid.
 */
export async function startPayment(
  db: Db,
  order: AwaitingOrder,
  now = new Date(),
): Promise<PaymentDto | null> {
  const gateway = cardGateway();
  if (!gateway) throw unavailable();
  let intent: CardIntent;
  try {
    const [known] = await repo.intentIds(db, order.id);
    if (known !== undefined) {
      intent = await gateway.get(known);
    } else {
      if (order.paymentDueAt !== null && order.paymentDueAt <= now) throw paymentExpired();
      intent = await gateway.create({
        checkoutId: order.checkoutId,
        orderNo: order.orderNo ?? '',
        amount: order.total,
      });
      if (!(await repo.saveIntent(db, order.id, intent.id, order.total))) {
        // The order moved on meanwhile. If it was cancelled, this intent must not be payable.
        intent = await gateway.cancel(intent.id);
      }
    }
  } catch (e) {
    if (e instanceof AppError) throw e;
    logger.error({ err: e, orderNo: order.orderNo }, 'Card payment could not be started');
    throw unavailable();
  }
  if (intent.status === 'succeeded') {
    await settle(db, intent, null); // paid, but the webhook has not arrived yet
    return null;
  }
  if (intent.status === 'canceled') {
    await repo.cancelUnpaid(db, order.id, [intent.id]);
    throw paymentExpired();
  }
  if (order.paymentDueAt !== null && order.paymentDueAt <= now) throw paymentExpired();
  if (intent.clientSecret === null) throw unavailable();
  return {
    clientSecret: intent.clientSecret,
    publishableKey: gateway.publishableKey,
    expiresAt: (order.paymentDueAt ?? now).toISOString(),
  };
}

/** POST /payments/stripe/webhook. Throwing (500) makes Stripe send the event again later. */
export async function handleWebhook(
  db: Db,
  rawBody: unknown,
  signature: string | undefined,
): Promise<void> {
  const gateway = cardGateway();
  if (!gateway) throw unavailable();
  let event: CardEvent;
  try {
    if (!Buffer.isBuffer(rawBody) || signature === undefined) throw new Error('No signed body');
    event = gateway.readEvent(rawBody, signature);
  } catch (e) {
    logger.warn({ reason: (e as Error).message.split('\n')[0] }, 'Webhook refused');
    throw badRequest('Invalid signature');
  }
  const { intent, refund } = event;
  if (refund) {
    const orderNo = await repo.refundFailed(db, refund.intentId, {
      id: event.id,
      type: event.type,
    });
    if (orderNo !== null)
      logger.error({ orderNo, ...refund }, 'Refund failed: the bank sent it back');
    return;
  }
  if (event.kind === null || intent?.checkoutId == null) return;
  const ref = { id: event.id, type: event.type };
  if (event.kind === 'succeeded') {
    await settle(db, intent, ref);
  } else if (event.kind === 'failed') {
    const { id, checkoutId, amount, currency } = intent;
    await repo.markFailed(db, { intentId: id, checkoutId, amount, currency }, ref);
  } else {
    const orderId = await repo.orderIdByCheckoutId(db, intent.checkoutId);
    if (orderId !== null) await repo.cancelUnpaid(db, orderId, [intent.id]);
  }
}

/**
 * Every minute (jobs/scheduler): card orders not paid in time. The intent is cancelled at the
 * gateway first, so the customer cannot pay any more; if it was paid after all, the payment wins.
 */
export async function expireUnpaidOrders(db: Db, now = new Date()): Promise<number> {
  const gateway = cardGateway();
  let cancelled = 0;
  for (const order of await repo.overdue(db, now)) {
    try {
      const intents = await repo.intentIds(db, order.id);
      if (intents.length > 0 && !gateway) continue; // keys removed: can't know if it was paid
      let canCancel = true;
      for (const id of intents) {
        const intent = await gateway?.cancel(id);
        if (intent?.status === 'succeeded') await settle(db, intent, null);
        if (intent?.status !== 'canceled') canCancel = false;
      }
      if (canCancel && (await repo.cancelUnpaid(db, order.id, intents))) {
        cancelled++;
        logger.info({ orderNo: order.orderNo }, 'Unpaid card order cancelled');
      }
    } catch (e) {
      logger.warn({ err: e, orderNo: order.orderNo }, 'Unpaid order not checked; trying again');
    }
  }
  return cancelled;
}
