import type {
  PaymentMethod,
  PaymentStatus,
  PrismaClient,
} from '../../../generated/prisma/client.js';
import { SAMPLE_CUSTOMER } from './customers.js';
import { tk } from './util.js';

/**
 * Sample orders from the track order page (PDF 07: #AR-10480) and Rahima's order history (PDF 09).
 * Development only. They took no stock and used no coupon, so shop numbers stay as they are.
 * Because the ids are set by hand, the next order placed on the site is AR-10483.
 */
const at = (time: string) => new Date(`2026-${time}:00+06:00`);

interface SampleOrder {
  id: number;
  name: string;
  phone: string;
  thana: string;
  addressLine: string;
  paymentMethod: PaymentMethod;
  paymentStatus: PaymentStatus;
  /** [SKU, Taka each, quantity] as bought then; today's catalog price may differ. */
  lines: [string, number, number][];
  coupon?: { code: string; discount: number };
  delivery: number;
  history: ['PENDING' | 'CONFIRMED' | 'PACKED' | 'SHIPPED' | 'DELIVERED' | 'CANCELLED', string][];
  courier?: { name: string; trackingCode: string };
}

const RAHIMA = {
  name: SAMPLE_CUSTOMER.name,
  phone: SAMPLE_CUSTOMER.phone,
  thana: 'Dhanmondi',
  addressLine: 'House 12, Road 5',
  paymentMethod: 'COD',
} as const;

const SAMPLE_ORDERS: SampleOrder[] = [
  {
    ...RAHIMA,
    id: 102,
    paymentStatus: 'UNPAID',
    lines: [['AM-SP-003', 260, 1]],
    delivery: 60,
    history: [
      ['PENDING', '10-30T10:20'],
      ['CANCELLED', '10-30T12:05'],
    ],
  },
  {
    ...RAHIMA,
    id: 210,
    paymentStatus: 'PAID',
    lines: [
      ['AM-SP-003', 260, 1],
      ['AM-SP-002', 140, 1],
    ],
    delivery: 60,
    history: [
      ['PENDING', '11-12T09:40'],
      ['CONFIRMED', '11-12T10:10'],
      ['PACKED', '11-12T13:00'],
      ['SHIPPED', '11-12T15:30'],
      ['DELIVERED', '11-13T11:20'],
    ],
    courier: { name: 'Delivery partner', trackingCode: 'CN-85120' },
  },
  {
    ...RAHIMA,
    id: 351,
    paymentStatus: 'PAID',
    lines: [
      ['AM-SP-001-500', 340, 1],
      ['AM-SP-004', 320, 1],
      ['AM-SP-003', 260, 1],
      ['AM-SP-009-500', 230, 1],
      ['AM-SP-002', 140, 1],
    ],
    delivery: 0,
    history: [
      ['PENDING', '11-28T16:15'],
      ['CONFIRMED', '11-28T16:50'],
      ['PACKED', '11-29T10:00'],
      ['SHIPPED', '11-29T11:30'],
      ['DELIVERED', '11-29T18:45'],
    ],
    courier: { name: 'Delivery partner', trackingCode: 'CN-86904' },
  },
  {
    id: 480,
    name: 'Nusrat Jahan',
    phone: '01812345678',
    thana: 'Mirpur',
    addressLine: 'House 7, Road 3, Mirpur 10',
    paymentMethod: 'NAGAD',
    paymentStatus: 'PAID',
    lines: [
      ['AM-SP-001', 180, 2],
      ['AM-SP-003', 260, 1],
      ['AM-SP-004', 320, 2],
    ],
    delivery: 60,
    history: [
      ['PENDING', '12-10T11:05'],
      ['CONFIRMED', '12-10T11:40'],
      ['PACKED', '12-10T14:10'],
      ['SHIPPED', '12-10T16:30'],
    ],
    courier: { name: 'Delivery partner', trackingCode: 'CN-88213' },
  },
  {
    ...RAHIMA,
    id: 482,
    paymentStatus: 'UNPAID',
    lines: [
      ['AM-SP-001', 180, 2],
      ['AM-SP-002', 140, 1],
      ['AM-SP-004', 320, 1],
    ],
    coupon: { code: 'ARMART10', discount: 82 },
    delivery: 60,
    history: [['PENDING', '12-10T15:12']],
  },
];

export async function seedSampleOrders(prisma: PrismaClient): Promise<void> {
  const customer = await prisma.customer.findFirst({
    where: { phone: SAMPLE_CUSTOMER.phone },
    select: { id: true },
  });
  const zone = await prisma.deliveryZone.findFirstOrThrow({ where: { nameEn: 'Inside Dhaka' } });
  const district = await prisma.district.findFirstOrThrow({ where: { nameEn: 'Dhaka' } });
  let added = 0;
  for (const o of SAMPLE_ORDERS) {
    // Already there, or a real order on this machine has the number.
    if (await prisma.order.findUnique({ where: { id: o.id }, select: { id: true } })) continue;
    const thana = await prisma.thana.findFirstOrThrow({
      where: { districtId: district.id, nameEn: o.thana },
    });
    const items = [];
    for (const [sku, price, quantity] of o.lines) {
      const v = await prisma.productVariant.findUniqueOrThrow({
        where: { sku },
        include: {
          product: { include: { images: { orderBy: { sortOrder: 'asc' }, take: 1 } } },
        },
      });
      items.push({
        productId: v.productId,
        variantId: v.id,
        productNameBn: v.product.nameBn,
        productNameEn: v.product.nameEn,
        variantLabelBn: v.labelBn,
        variantLabelEn: v.labelEn,
        sku,
        imagePath: v.product.images[0]?.path ?? null,
        unitPrice: tk(price),
        compareAtPrice: v.compareAtPrice,
        quantity,
        lineTotal: tk(price * quantity),
      });
    }
    const subtotal = items.reduce((sum, i) => sum + i.lineTotal, 0);
    const discount = tk(o.coupon?.discount ?? 0);
    const last = o.history.at(-1);
    const placedAt = o.history[0]?.[1];
    if (!last || placedAt === undefined) continue;
    await prisma.order.create({
      data: {
        id: o.id,
        orderNo: `AR-${String(10000 + o.id)}`,
        customerId: o.phone === SAMPLE_CUSTOMER.phone ? (customer?.id ?? null) : null,
        name: o.name,
        phone: o.phone,
        divisionId: district.divisionId,
        districtId: district.id,
        thanaId: thana.id,
        addressLine: o.addressLine,
        zoneId: zone.id,
        zoneNameBn: zone.nameBn,
        zoneNameEn: zone.nameEn,
        zoneEtaBn: zone.etaBn,
        zoneEtaEn: zone.etaEn,
        etaDays: zone.etaDays,
        subtotal,
        discount,
        deliveryCharge: tk(o.delivery),
        total: subtotal - discount + tk(o.delivery),
        couponCode: o.coupon?.code ?? null,
        paymentMethod: o.paymentMethod,
        paymentStatus: o.paymentStatus,
        status: last[0],
        checkoutId: `00000000-0000-4000-8000-${String(o.id).padStart(12, '0')}`,
        confirmationTokenHash: '0'.repeat(64), // no token opens it
        courierName: o.courier?.name ?? null,
        trackingCode: o.courier?.trackingCode ?? null,
        createdAt: at(placedAt),
        items: { create: items },
        history: { create: o.history.map(([status, time]) => ({ status, createdAt: at(time) })) },
      },
    });
    added++;
  }
  process.stdout.write(`[seed] sample-orders: ${String(added)} added\n`);
}
