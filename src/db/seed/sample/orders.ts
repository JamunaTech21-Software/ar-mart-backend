import type {
  PaymentMethod,
  PaymentStatus,
  PrismaClient,
} from '../../../generated/prisma/client.js';
import { DAY_MS, dhakaDate, dhakaDateTime } from '../../../lib/dhaka-time.js';
import { SAMPLE_CUSTOMER } from './customers.js';
import { tk } from './util.js';

/**
 * Sample orders from the track order page (PDF 07: #AR-10480), Rahima's order history (PDF 09), the
 * admin's order list (PDF 13) and the customer list (PDF 18).
 * Development only. They took no stock and used no coupon, so shop numbers stay as they are.
 * Because the ids are set by hand, the next order placed on the site is AR-10483.
 */
/** "12-10T14:40" is in 2026; "2027-01-05T09:00" is used as it is. Bangladesh time. */
const at = (time: string) => new Date(`${/^\d{4}-/.test(time) ? '' : '2026-'}${time}:00+06:00`);

interface SampleOrder {
  id: number;
  name: string;
  phone: string;
  thana: string;
  /** Dhaka if left out; any other district is "Outside Dhaka". */
  district?: string;
  addressLine: string;
  paymentMethod: PaymentMethod;
  paymentStatus: PaymentStatus;
  /** [SKU, Taka each, quantity] as bought then; today's catalog price may differ. */
  lines: [string, number, number][];
  coupon?: { code: string; discount: number };
  delivery: number;
  history: [
    'PENDING' | 'CONFIRMED' | 'PACKED' | 'SHIPPED' | 'DELIVERED' | 'CANCELLED' | 'RETURNED',
    string,
  ][];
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
    id: 475,
    name: 'Rakib Hossain',
    phone: '01912000475',
    thana: 'Gulshan',
    addressLine: 'Block C, Bashundhara',
    paymentMethod: 'NAGAD',
    paymentStatus: 'REFUNDED',
    lines: [
      ['AM-SP-003', 260, 1],
      ['AM-TD-001', 260, 1],
    ],
    delivery: 60,
    history: [
      ['PENDING', '12-08T18:44'],
      ['CONFIRMED', '12-08T19:10'],
      ['SHIPPED', '12-09T10:00'],
      ['RETURNED', '12-10T12:30'],
    ],
    courier: { name: 'Delivery partner', trackingCode: 'CN-88102' },
  },
  {
    id: 476,
    name: 'Ayesha Siddika',
    phone: '01912000476',
    district: 'Cumilla',
    thana: 'Adarsha Sadar',
    addressLine: 'Kandirpar',
    paymentMethod: 'BKASH',
    paymentStatus: 'PAID',
    lines: [
      ['AM-CB-001', 520, 1],
      ['AM-SP-004', 320, 1],
      ['AM-SP-003', 260, 1],
      ['AM-SP-001', 180, 1],
      ['AM-SP-002', 140, 1],
      ['AM-SP-009', 120, 1],
    ],
    delivery: 0,
    history: [
      ['PENDING', '12-09T13:15'],
      ['CONFIRMED', '12-09T13:30'],
      ['PACKED', '12-09T15:00'],
      ['SHIPPED', '12-09T17:00'],
      ['DELIVERED', '12-11T12:40'],
    ],
    courier: { name: 'Delivery partner', trackingCode: 'CN-88140' },
  },
  {
    id: 477,
    name: 'Sabbir Ahmed',
    phone: '01912000477',
    district: 'Sylhet',
    thana: 'Sylhet Sadar',
    addressLine: 'Zindabazar',
    paymentMethod: 'COD',
    paymentStatus: 'UNPAID',
    lines: [
      ['AM-SP-002', 140, 1],
      ['AM-SP-008', 140, 1],
    ],
    delivery: 120,
    history: [
      ['PENDING', '12-09T17:02'],
      ['CANCELLED', '12-09T18:20'],
    ],
  },
  {
    id: 478,
    name: 'Farzana Islam',
    phone: '01912000478',
    thana: 'Uttara',
    addressLine: 'House 21, Road 11, Sector 7',
    paymentMethod: 'CARD',
    paymentStatus: 'PAID',
    lines: [
      ['AM-SP-004', 320, 1],
      ['AM-SP-003', 260, 1],
      ['AM-SP-001', 180, 1],
      ['AM-RL-001', 160, 1],
    ],
    delivery: 60,
    history: [
      ['PENDING', '12-09T19:30'],
      ['CONFIRMED', '12-09T19:45'],
      ['PACKED', '12-10T09:30'],
      ['SHIPPED', '12-10T10:30'],
      ['DELIVERED', '12-10T17:10'],
    ],
    courier: { name: 'Delivery partner', trackingCode: 'CN-88177' },
  },
  {
    id: 479,
    name: 'Mahmudul Karim',
    phone: '01912000479',
    district: 'Chattogram',
    thana: 'Hathazari',
    addressLine: 'College Road',
    paymentMethod: 'COD',
    paymentStatus: 'UNPAID',
    lines: [['AM-WS-001', 200, 1]],
    delivery: 120,
    history: [['PENDING', '12-10T09:48']],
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
    id: 481,
    name: 'Tanvir Hasan',
    phone: '01912000481',
    district: 'Feni',
    thana: 'Feni Sadar',
    addressLine: 'Trunk Road',
    paymentMethod: 'COD',
    paymentStatus: 'UNPAID',
    lines: [
      ['AM-SP-003', 260, 1],
      ['AM-SP-001-100', 80, 1],
    ],
    delivery: 120,
    history: [
      ['PENDING', '12-10T14:40'],
      ['CONFIRMED', '12-10T14:55'],
    ],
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

/**
 * Earlier orders of the PDF 18 customers, so the customer list shows every segment: Nusrat VIP
 * (9 orders), Farzana Repeat (6), Sabbir "Returned twice" (3), Tanvir New (2, both in December).
 */
function earlier(
  sameAs: number,
  orders: [id: number, day: string, end: 'DELIVERED' | 'RETURNED', sku: string, taka: number][],
): SampleOrder[] {
  const found = SAMPLE_ORDERS.find((o) => o.id === sameAs);
  if (!found) throw new Error(`No sample order ${String(sameAs)}`);
  // No coupon: these orders used none.
  const base: SampleOrder = { ...found };
  delete base.coupon;
  return orders.map(([id, day, end, sku, taka]) => ({
    ...base,
    id,
    paymentMethod: 'COD',
    paymentStatus: end === 'DELIVERED' ? 'PAID' : 'UNPAID',
    lines: [[sku, taka, 1]],
    history: [
      ['PENDING', `${day}T10:00`],
      ['CONFIRMED', `${day}T11:00`],
      ['SHIPPED', `${day}T16:00`],
      [end, `${day}T20:00`],
    ],
    courier: { name: 'Delivery partner', trackingCode: `CN-7${String(id)}` },
  }));
}
SAMPLE_ORDERS.push(
  ...earlier(480, [
    [301, '08-02', 'DELIVERED', 'AM-SP-004', 320],
    [302, '08-20', 'DELIVERED', 'AM-SP-003', 260],
    [303, '09-05', 'DELIVERED', 'AM-SP-004', 320],
    [304, '09-24', 'DELIVERED', 'AM-SP-001', 180],
    [305, '10-08', 'DELIVERED', 'AM-SP-004', 320],
    [306, '10-27', 'DELIVERED', 'AM-SP-003', 260],
    [307, '11-10', 'DELIVERED', 'AM-SP-004', 320],
    [308, '11-28', 'DELIVERED', 'AM-SP-001', 180],
  ]),
  ...earlier(478, [
    [311, '09-14', 'DELIVERED', 'AM-SP-003', 260],
    [312, '10-03', 'DELIVERED', 'AM-SP-001', 180],
    [313, '10-22', 'DELIVERED', 'AM-SP-004', 320],
    [314, '11-09', 'DELIVERED', 'AM-SP-003', 260],
    [315, '11-26', 'DELIVERED', 'AM-SP-001', 180],
  ]),
  ...earlier(477, [
    [321, '10-12', 'RETURNED', 'AM-SP-004', 320],
    [322, '11-15', 'RETURNED', 'AM-SP-003', 260],
  ]),
  ...earlier(481, [[325, '12-02', 'DELIVERED', 'AM-SP-003', 260]]),
);

/**
 * Orders of the last 30 days, dated from the day the seed runs, so the dashboard (PDF 12) has
 * today's numbers and a full chart. Ten other customers with a few orders each, so the PDF 18
 * customers keep their segments. Ids 400–474 keep the next site order at AR-10483.
 */
function recentOrders(now: Date): SampleOrder[] {
  const people = [
    ['Shirin Akter', '01711000501', 'Dhanmondi'],
    ['Rakib Hossain', '01811000502', 'Mirpur'],
    ['Jannat Ara', '01911000503', 'Uttara'],
    ['Imran Kabir', '01611000504', 'Gulshan'],
    ['Mitu Rahman', '01511000505', 'Dhanmondi'],
    ['Arif Chowdhury', '01711000506', 'Mirpur'],
    ['Sumaiya Khan', '01811000507', 'Uttara'],
    ['Habib Ullah', '01911000508', 'Gulshan'],
    ['Nasrin Sultana', '01611000509', 'Dhanmondi'],
    ['Rasel Mia', '01511000510', 'Mirpur'],
  ] as const;
  const lines: [string, number, number][][] = [
    [['AM-SP-001', 180, 2]],
    [['AM-SP-004', 320, 1]],
    [
      ['AM-SP-003', 260, 1],
      ['AM-SP-001-100', 80, 2],
    ],
    [['AM-SP-001', 180, 1]],
    [
      ['AM-SP-004', 320, 2],
      ['AM-SP-003', 260, 1],
    ],
  ];
  const orders: SampleOrder[] = [];
  let id = 400;
  for (let back = 29; back >= 0 && id <= 474; back--) {
    const day = dhakaDate(new Date(now.getTime() - back * DAY_MS));
    const count = back === 0 ? 3 : 1 + ((back * 7) % 3);
    for (let k = 0; k < count && id <= 474; k++, id++) {
      const [name, phone, thana] = people[id % people.length] ?? people[0];
      const hour = 9 + k * 3;
      const t = (h: number) =>
        `${day}T${String(h).padStart(2, '0')}:${String((id * 7) % 60).padStart(2, '0')}`;
      // Today's orders were placed in the last two hours, still waiting.
      const placed =
        back === 0
          ? dhakaDateTime(new Date(now.getTime() - (20 + k * 40) * 60_000)).replace(' ', 'T')
          : t(hour);
      const end =
        back === 0
          ? 'PENDING'
          : back === 1
            ? k === 0
              ? 'CONFIRMED'
              : 'PENDING'
            : back === 2
              ? 'SHIPPED'
              : id % 11 === 0
                ? 'RETURNED'
                : id % 7 === 0
                  ? 'CANCELLED'
                  : 'DELIVERED';
      const steps: SampleOrder['history'] = [['PENDING', placed]];
      if (end === 'CANCELLED') steps.push(['CANCELLED', t(hour + 1)]);
      else if (end !== 'PENDING') {
        steps.push(['CONFIRMED', t(hour + 1)]);
        if (end !== 'CONFIRMED') steps.push(['SHIPPED', t(hour + 2)]);
        if (end === 'DELIVERED' || end === 'RETURNED') steps.push([end, t(hour + 4)]);
      }
      orders.push({
        id,
        name,
        phone,
        thana,
        addressLine: `House ${String(id % 40)}, Road ${String(id % 12)}`,
        paymentMethod: 'COD',
        paymentStatus: end === 'DELIVERED' ? 'PAID' : 'UNPAID',
        lines: lines[id % lines.length] ?? [],
        delivery: 60,
        history: steps,
        ...(end === 'SHIPPED' || end === 'DELIVERED' || end === 'RETURNED'
          ? { courier: { name: 'Delivery partner', trackingCode: `CN-8${String(id)}` } }
          : {}),
      });
    }
  }
  return orders;
}

export async function seedSampleOrders(prisma: PrismaClient): Promise<void> {
  const customer = await prisma.customer.findFirst({
    where: { phone: SAMPLE_CUSTOMER.phone },
    select: { id: true },
  });
  let added = 0;
  for (const o of [...SAMPLE_ORDERS, ...recentOrders(new Date())]) {
    // Already there, or a real order on this machine has the number.
    if (await prisma.order.findUnique({ where: { id: o.id }, select: { id: true } })) continue;
    const nameEn = o.district ?? 'Dhaka';
    const district = await prisma.district.findFirstOrThrow({ where: { nameEn } });
    const zone = await prisma.deliveryZone.findFirstOrThrow({
      where: { nameEn: nameEn === 'Dhaka' ? 'Inside Dhaka' : 'Outside Dhaka' },
    });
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
        receivedAt: at(placedAt),
        items: { create: items },
        history: { create: o.history.map(([status, time]) => ({ status, createdAt: at(time) })) },
      },
    });
    added++;
  }
  process.stdout.write(`[seed] sample-orders: ${String(added)} added\n`);
}
