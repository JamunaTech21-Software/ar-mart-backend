import type { Prisma, PrismaClient } from '../../generated/prisma/client.js';
import { toCsv } from '../../lib/csv.js';
import { dhakaDateTime } from '../../lib/dhaka-time.js';
import { conflict, notFound } from '../../lib/http/errors.js';
import { toTaka } from '../../lib/money.js';
import { checkoutRepository } from '../checkout/checkout.repository.js';
import { toOrderDto } from '../checkout/checkout.service.js';
import { getStoreInfo } from '../content/store-info.service.js';
import { loadLocations } from '../locations/locations.service.js';
import { MAX_EXPORT_ORDERS, type OrderFilterInput } from './admin-orders.schemas.js';
import { inTab, NEWEST, orderFilter } from './admin-orders.service.js';
import { renderInvoices } from './invoice.js';
import { toProgress } from './orders.service.js';

/** Files from the order list (PDF 13, plan.md P7-BE-03): CSV and printable invoices. */
type Db = PrismaClient;

const EXPORT = {
  orderNo: true,
  receivedAt: true,
  createdAt: true,
  status: true,
  name: true,
  phone: true,
  email: true,
  addressLine: true,
  zoneNameEn: true,
  subtotal: true,
  discount: true,
  couponCode: true,
  deliveryCharge: true,
  total: true,
  paymentMethod: true,
  paymentStatus: true,
  courierName: true,
  trackingCode: true,
  note: true,
  thana: { select: { nameEn: true } },
  district: { select: { nameEn: true } },
  division: { select: { nameEn: true } },
  items: {
    orderBy: { id: 'asc' },
    select: { productNameEn: true, variantLabelEn: true, sku: true, quantity: true },
  },
} satisfies Prisma.OrderSelect;
export type ExportOrder = Prisma.OrderGetPayload<{ select: typeof EXPORT }>;

const word = (code: string) => code.charAt(0) + code.slice(1).toLowerCase().replaceAll('_', ' ');
const METHODS = { COD: 'Cash on delivery', CARD: 'Card', BKASH: 'bKash', NAGAD: 'Nagad' } as const;

const COLUMNS: readonly [string, (o: ExportOrder) => string | number | null][] = [
  ['Order', (o) => o.orderNo],
  ['Date', (o) => dhakaDateTime(o.receivedAt ?? o.createdAt)],
  ['Status', (o) => word(o.status)],
  ['Customer', (o) => o.name],
  // With a dash Excel keeps it as text; 01712345678 would become the number 1712345678.
  ['Phone', (o) => `${o.phone.slice(0, 5)}-${o.phone.slice(5)}`],
  ['Email', (o) => o.email],
  ['Address', (o) => o.addressLine],
  ['Thana', (o) => o.thana.nameEn],
  ['District', (o) => o.district.nameEn],
  ['Division', (o) => o.division.nameEn],
  ['Delivery zone', (o) => o.zoneNameEn],
  [
    'Items',
    (o) =>
      o.items
        .map((i) => `${i.productNameEn} ${i.variantLabelEn} (${i.sku}) x ${String(i.quantity)}`)
        .join('; '),
  ],
  ['Units', (o) => o.items.reduce((sum, i) => sum + i.quantity, 0)],
  ['Subtotal', (o) => toTaka(o.subtotal)],
  ['Discount', (o) => toTaka(o.discount)],
  ['Coupon', (o) => o.couponCode],
  ['Delivery charge', (o) => toTaka(o.deliveryCharge)],
  ['Total', (o) => toTaka(o.total)],
  ['Payment', (o) => METHODS[o.paymentMethod]],
  ['Payment status', (o) => word(o.paymentStatus)],
  ['Courier', (o) => o.courierName],
  ['Tracking code', (o) => o.trackingCode],
  ['Customer note', (o) => o.note],
];

export const ordersCsv = (orders: readonly ExportOrder[]): string =>
  toCsv([COLUMNS.map(([name]) => name), ...orders.map((o) => COLUMNS.map(([, get]) => get(o)))]);

export async function exportOrders(
  db: Db,
  query: OrderFilterInput,
  now = new Date(),
): Promise<string> {
  const where = { ...orderFilter(query, now), ...inTab(query.tab) };
  const total = await db.order.count({ where });
  if (total > MAX_EXPORT_ORDERS) {
    throw conflict(
      `${total.toLocaleString('en-US')} orders are too many for one file (at most ${MAX_EXPORT_ORDERS.toLocaleString('en-US')}). Choose a shorter period`,
    );
  }
  return ordersCsv(
    await db.order.findMany({ where, orderBy: NEWEST, take: MAX_EXPORT_ORDERS, select: EXPORT }),
  );
}

/** In the order they were asked for. */
export async function invoicesFor(db: Db, orderNos: readonly string[]): Promise<string> {
  const [found, loc, shop] = await Promise.all([
    checkoutRepository.findByOrderNos(db, orderNos),
    loadLocations(db),
    getStoreInfo(db),
  ]);
  const byNo = new Map(found.map((o) => [o.orderNo, o]));
  const orders = orderNos.map((orderNo) => {
    const row = byNo.get(orderNo);
    if (!row) throw notFound(`Order ${orderNo} not found`);
    if (row.status === 'AWAITING_PAYMENT') {
      throw conflict(`The invoice of ${orderNo} is ready once the order is paid`);
    }
    return { order: toOrderDto(loc, row), receivedAt: toProgress(row).receivedAt };
  });
  return renderInvoices(orders, shop);
}
