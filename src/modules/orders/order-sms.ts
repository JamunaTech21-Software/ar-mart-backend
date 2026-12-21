import type { OrderStatus, PaymentMethod, PaymentStatus } from '../../generated/prisma/client.js';
import { logger } from '../../lib/logger.js';
import { toTaka } from '../../lib/money.js';
import { sendSms } from '../messaging/sms.service.js';

export interface SmsOrder {
  orderNo: string | null;
  phone: string;
  total: number;
  paymentMethod: PaymentMethod;
  paymentStatus: PaymentStatus;
  courierName: string | null;
  trackingCode: string | null;
  /** What the courier collects; null = the total. */
  codAmount: number | null;
}

/**
 * What the customer is told about a new status; null = nothing for this status. Plain letters only
 * ("Tk", not ৳): one special character would more than double the price of the SMS.
 */
export function statusSms(to: OrderStatus, o: SmsOrder, hotline: string | null): string | null {
  const order = `your order ${o.orderNo ?? ''}`;
  const tk = (poisha: number) => `Tk ${toTaka(poisha).toLocaleString('en-US')}`;
  const amount = tk(o.total);
  const toPay = o.paymentMethod === 'COD' && o.paymentStatus !== 'PAID';
  switch (to) {
    // Only for orders staff entered: the shop tells its customers at checkout.
    case 'PENDING':
      return `AR Mart: ${order} is placed. Total ${amount}${toPay ? ', pay on delivery' : ', paid'}.`;
    case 'CONFIRMED':
      return `AR Mart: ${order} is confirmed. Total ${amount}${toPay ? ', pay on delivery' : ', paid'}.`;
    case 'SHIPPED': {
      const collect = o.codAmount ?? o.total;
      const parcel = [o.courierName, o.trackingCode].filter(Boolean).join(', ');
      return `AR Mart: ${order} is on its way${parcel ? ` (${parcel})` : ''}.${toPay && collect > 0 ? ` Please keep ${tk(collect)} ready.` : ''}`;
    }
    case 'DELIVERED':
      return `AR Mart: ${order} has been delivered. Thank you for shopping with us.`;
    case 'CANCELLED':
      return `AR Mart: ${order} has been cancelled.${o.paymentStatus === 'PAID' ? ' Your payment will be refunded.' : ''}${hotline ? ` Questions? Call ${hotline}.` : ''}`;
    default:
      return null;
  }
}

export type SmsOutcome = 'SENT' | 'FAILED' | 'NONE';

/** After the change is saved. A failed SMS is reported, it never undoes the change. */
export async function tellCustomer(
  to: OrderStatus,
  order: SmsOrder,
  hotline: string | null,
): Promise<SmsOutcome> {
  const text = statusSms(to, order, hotline);
  if (text === null) return 'NONE';
  try {
    await sendSms(order.phone, text);
    return 'SENT';
  } catch (e) {
    logger.warn({ err: e, orderNo: order.orderNo }, 'Order SMS not sent');
    return 'FAILED';
  }
}
