import type { OrderStatus, PaymentMethod, PaymentStatus } from '../../generated/prisma/client.js';

/**
 * The courier partners staff can choose (PDF 14). Everything about a partner is in this list, so
 * the pages and the order code need no change when one gets an API (plan.md 7E): then it no longer
 * needs a code typed by staff.
 */
export interface Courier {
  /** Saved on the order; never rename one. */
  code: CourierCode;
  /** For staff. */
  name: string;
  /** For the customer: tracking page and SMS (plain letters only). */
  publicName: string;
  /** Staff type or scan the code from the parcel label. */
  needsTrackingCode: boolean;
}

export const COURIER_CODES = ['STEADFAST', 'PATHAO', 'REDX', 'OWN'] as const;
export type CourierCode = (typeof COURIER_CODES)[number];

export const COURIERS = {
  STEADFAST: partner('STEADFAST', 'Steadfast'),
  PATHAO: partner('PATHAO', 'Pathao'),
  REDX: partner('REDX', 'RedX'),
  OWN: {
    code: 'OWN',
    name: 'Own delivery',
    publicName: 'AR Mart delivery',
    needsTrackingCode: false,
  },
} as const satisfies Record<CourierCode, Courier>;

function partner<C extends CourierCode>(code: C, name: string) {
  return { code, name, publicName: name, needsTrackingCode: true };
}

/** The courier of an order; null for orders from before 7C or shipped without a courier. */
export const courierOf = (code: string | null): Courier | null =>
  Object.values(COURIERS).find((c) => c.code === code) ?? null;

/** A parcel can be sent once the order is confirmed. */
export const canSend = (status: OrderStatus) => status === 'CONFIRMED' || status === 'PACKED';

const TO_COLLECT: readonly OrderStatus[] = ['PENDING', 'CONFIRMED', 'PACKED', 'SHIPPED'];

/** Poisha the courier has to collect: the total of an unpaid COD order, otherwise nothing. */
export const codDue = (o: {
  status: OrderStatus;
  paymentMethod: PaymentMethod;
  paymentStatus: PaymentStatus;
  total: number;
}): number =>
  o.paymentMethod === 'COD' && o.paymentStatus === 'UNPAID' && TO_COLLECT.includes(o.status)
    ? o.total
    : 0;
