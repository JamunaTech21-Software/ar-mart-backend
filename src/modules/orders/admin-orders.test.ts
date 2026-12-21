import request from 'supertest';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { createApp } from '../../app.js';
import type { OrderStatus, PrismaClient } from '../../generated/prisma/client.js';
import { parseCsv } from '../../lib/csv.js';
import { resetFakeDb } from '../../test/fake-auth-db.js';
import { staffCookie } from '../../test/staff-login.js';
import { sendSms } from '../messaging/sms.service.js';
import { type ExportOrder, ordersCsv } from './admin-orders-files.service.js';
import { AdminOrdersQuery, AdminStatusBody } from './admin-orders.schemas.js';
import {
  bulkOrders,
  nextStatuses,
  orderFilter,
  setOrderStatus,
  tabCounts,
  toRow,
} from './admin-orders.service.js';
import { statusSms } from './order-sms.js';
import type { StatusChange } from './orders.repository.js';

vi.mock('../../lib/logger.js', () => import('../../test/logger-mock.js'));
vi.mock('../../lib/prisma.js', async () => ({
  prisma: (await import('../../test/fake-auth-db.js')).fakeDb,
}));
vi.mock('../messaging/sms.service.js', () => ({ sendSms: vi.fn(() => Promise.resolve()) }));
vi.mock('../content/store-info.service.js', () => ({
  getStoreInfo: () => Promise.resolve({ hotline: '09600-000000' }),
}));

type Row = Parameters<typeof toRow>[0];
const orders = new Map<string, Row>();
const changes: StatusChange[] = [];
/** Order numbers someone else changes at the last moment. */
const racing = new Set<string>();
vi.mock('./orders.repository.js', () => ({
  ordersRepository: {
    changeStatus: (_db: unknown, c: StatusChange) => {
      const row = [...orders.values()].find((o) => o.id === c.orderId);
      if (row?.status !== c.from || racing.has(row.orderNo ?? '')) {
        return Promise.resolve(false);
      }
      row.status = c.to;
      if (c.paymentStatus) row.paymentStatus = c.paymentStatus;
      changes.push(c);
      return Promise.resolve(true);
    },
  },
}));
const db = {
  order: {
    findUnique: ({ where }: { where: { orderNo: string } }) => {
      const row = orders.get(where.orderNo);
      return Promise.resolve(row ? { ...row } : null);
    },
    findMany: ({ where }: { where: { orderNo: { in: string[] } } }) =>
      Promise.resolve(
        where.orderNo.in.flatMap((n) => {
          const row = orders.get(n);
          return row ? [{ ...row }] : [];
        }),
      ),
  },
} as unknown as PrismaClient;

const order = (id: number, status: OrderStatus = 'PENDING', over: Partial<Row> = {}): Row => ({
  id,
  orderNo: `AR-${String(10000 + id)}`,
  createdAt: new Date('2026-12-10T09:00:00Z'),
  receivedAt: new Date('2026-12-10T09:12:00Z'),
  name: 'Rahima Akter',
  phone: '01712345678',
  total: 79800,
  paymentMethod: 'COD',
  paymentStatus: 'UNPAID',
  status,
  courierName: null,
  trackingCode: null,
  courierCode: null,
  codAmount: null,
  thana: { nameBn: 'ধ', nameEn: 'Dhanmondi' },
  district: { nameBn: 'ঢ', nameEn: 'Dhaka' },
  items: [{ quantity: 2 }, { quantity: 1 }],
  ...over,
});
const add = (...rows: Row[]) => {
  for (const r of rows) orders.set(r.orderNo ?? '', r);
};
const NOW = new Date('2026-12-20T19:00:00Z'); // 21 December, 1 at night in Bangladesh
const filter = (q: object) => orderFilter(AdminOrdersQuery.parse(q), NOW);
const sms = vi.mocked(sendSms);

beforeEach(() => {
  resetFakeDb();
  orders.clear();
  changes.length = 0;
  racing.clear();
  sms.mockReset().mockResolvedValue();
});

describe('filters', () => {
  it('never show unpaid card orders unless asked for', () => {
    expect(filter({})).toEqual({ receivedAt: { not: null } });
    expect(filter({ unpaidCards: 'true' })).toEqual({ receivedAt: null });
    expect(filter({ unpaidCards: 'false' })).toEqual({ receivedAt: { not: null } });
  });

  it('days are days in Bangladesh, today included', () => {
    expect(filter({ period: 'today' }).receivedAt).toEqual({ gte: new Date('2026-12-20T18:00Z') });
    expect(filter({ period: '7d' }).receivedAt).toEqual({ gte: new Date('2026-12-14T18:00Z') });
    expect(filter({ period: '7d', from: '2026-12-01', to: '2026-12-01' }).receivedAt).toEqual({
      gte: new Date('2026-11-30T18:00Z'),
      lt: new Date('2026-12-01T18:00Z'),
    });
    expect(filter({ period: 'today', unpaidCards: 'true' })).toEqual({
      receivedAt: null,
      createdAt: { gte: new Date('2026-12-20T18:00Z') },
    });
    expect(AdminOrdersQuery.safeParse({ from: '2026-12-02', to: '2026-12-01' }).success).toBe(
      false,
    );
  });

  it('search order number, phone and name', () => {
    expect(filter({ q: '#AR-10482' }).OR).toContainEqual({ orderNo: { startsWith: 'AR-10482' } });
    expect(filter({ q: '+880 1712-345678' }).OR).toContainEqual({
      phone: { contains: '01712345678' },
    });
    expect(filter({ q: 'rahima 50%' }).OR).toEqual([
      { AND: [{ name: { contains: 'rahima' } }, { name: { contains: '50\\%' } }] },
    ]);
  });

  it('packed orders count as "Confirmed"', () => {
    const n = new Map<OrderStatus, number>([
      ['PENDING', 12],
      ['CONFIRMED', 10],
      ['PACKED', 8],
      ['RETURNED', 1],
    ]);
    expect(tabCounts(n)).toEqual({
      all: 31,
      pending: 12,
      confirmed: 18,
      shipped: 0,
      delivered: 0,
      cancelled: 0,
      returned: 1,
    });
  });
});

describe('rows', () => {
  it('count products and units, and say what is possible next', () => {
    expect(toRow(order(482))).toMatchObject({
      orderNo: 'AR-10482',
      receivedAt: '2026-12-10T09:12:00.000Z',
      itemCount: 2,
      unitCount: 3,
      total: 798,
      nextStatuses: ['CONFIRMED', 'PACKED', 'SHIPPED', 'DELIVERED', 'CANCELLED'],
    });
    expect(nextStatuses('SHIPPED')).toEqual(['DELIVERED', 'RETURNED']);
    expect(nextStatuses('CANCELLED')).toEqual([]);
    expect(nextStatuses('AWAITING_PAYMENT')).toEqual([]);
  });
});

describe('one order', () => {
  it('is confirmed once, with who did it and an SMS', async () => {
    add(order(1));
    const body = { from: 'PENDING', status: 'CONFIRMED', sendSms: true } as const;
    const r = await setOrderStatus(db, 7, 'AR-10001', body);
    expect(r).toMatchObject({ sms: 'SENT', order: { status: 'CONFIRMED' } });
    expect(changes).toMatchObject([{ to: 'CONFIRMED', adminUserId: 7, reason: null }]);
    expect(sms).toHaveBeenCalledWith(
      '01712345678',
      'AR Mart: your order AR-10001 is confirmed. Total Tk 798, pay on delivery.',
    );
    await expect(setOrderStatus(db, 8, 'AR-10001', body)).rejects.toMatchObject({
      status: 409,
      details: { status: 'CONFIRMED' },
    });
    expect(changes).toHaveLength(1);
  });

  it('a failed SMS keeps the change; no SMS without the tick or for PACKED', async () => {
    add(order(1), order(2), order(3));
    sms.mockRejectedValueOnce(new Error('down'));
    const to = (no: number, status: 'CONFIRMED' | 'PACKED', tick: boolean) =>
      setOrderStatus(db, 7, `AR-${String(10000 + no)}`, { from: 'PENDING', status, sendSms: tick });
    expect(await to(1, 'CONFIRMED', true)).toMatchObject({
      sms: 'FAILED',
      order: { status: 'CONFIRMED' },
    });
    expect((await to(2, 'CONFIRMED', false)).sms).toBe('NONE');
    expect((await to(3, 'PACKED', true)).sms).toBe('NONE');
    expect(sms).toHaveBeenCalledTimes(1);
  });

  it('delivered cash orders are paid; a shipped order cannot be cancelled', async () => {
    add(order(1, 'SHIPPED'));
    await expect(
      setOrderStatus(db, 7, 'AR-10001', {
        from: 'SHIPPED',
        status: 'CANCELLED',
        sendSms: true,
        reason: 'Too late',
      }),
    ).rejects.toMatchObject({ status: 409 });
    expect(sms).not.toHaveBeenCalled();
    const r = await setOrderStatus(db, 7, 'AR-10001', {
      from: 'SHIPPED',
      status: 'DELIVERED',
      sendSms: false,
    });
    expect(r.order.paymentStatus).toBe('PAID');
  });

  it('cancelling needs a reason', () => {
    const body = { from: 'PENDING', status: 'CANCELLED', sendSms: true };
    expect(AdminStatusBody.safeParse(body).error?.issues[0]?.path).toEqual(['reason']);
    expect(AdminStatusBody.safeParse({ ...body, reason: 'Fake order' }).success).toBe(true);
  });
});

describe('several orders', () => {
  it('does what is possible and reports the rest', async () => {
    add(order(1), order(2, 'SHIPPED'), order(3), order(4));
    racing.add('AR-10003');
    sms.mockRejectedValueOnce(new Error('down'));
    const r = await bulkOrders(db, 7, {
      orderNos: ['AR-10001', 'AR-10002', 'AR-10003', 'AR-10004', 'AR-99999'],
      action: 'cancel',
      sendSms: true,
      reason: 'Out of stock',
    });
    expect(r).toEqual({
      done: ['AR-10001', 'AR-10004'],
      failed: [
        { orderNo: 'AR-10002', reason: 'NOT_POSSIBLE', status: 'SHIPPED' },
        { orderNo: 'AR-10003', reason: 'JUST_CHANGED', status: 'PENDING' },
        { orderNo: 'AR-99999', reason: 'NOT_FOUND', status: null },
      ],
      smsFailed: ['AR-10001'],
    });
    expect(changes.map((c) => c.reason)).toEqual(['Out of stock', 'Out of stock']);
  });
});

describe('SMS texts', () => {
  const o = { ...order(1), courierName: 'RedX', trackingCode: 'CN-1' };
  it('say what matters, in plain letters that keep one SMS short', () => {
    const texts = (['CONFIRMED', 'SHIPPED', 'DELIVERED', 'CANCELLED'] as const).map(
      (s) => statusSms(s, { ...o, paymentStatus: 'PAID' }, '09600-000000') ?? '',
    );
    texts.push(statusSms('SHIPPED', o, null) ?? '');
    expect(texts[4]).toBe(
      'AR Mart: your order AR-10001 is on its way (RedX, CN-1). Please keep Tk 798 ready.',
    );
    expect(texts[3]).toContain('Your payment will be refunded. Questions? Call 09600-000000.');
    for (const t of texts) {
      expect(t).toMatch(/^[\x20-\x7e]+$/);
      expect(t.length).toBeLessThanOrEqual(160);
    }
    expect(statusSms('RETURNED', o, null)).toBeNull();
  });
});

describe('CSV', () => {
  it('keeps the 0 of phone numbers and never runs what a customer typed', () => {
    const csv = ordersCsv([
      {
        ...order(482),
        email: null,
        addressLine: '=HYPERLINK("http://x")',
        zoneNameEn: 'Inside Dhaka',
        subtotal: 82000,
        discount: 8200,
        couponCode: 'ARMART10',
        deliveryCharge: 6000,
        note: 'বিকেল ৫টার পর, "call"\nfirst',
        division: { nameEn: 'Dhaka' },
        items: [
          { productNameEn: 'Chili Powder', variantLabelEn: '250g', sku: 'AM-SP-001', quantity: 2 },
          { productNameEn: 'Salt', variantLabelEn: '1kg', sku: 'S', quantity: 1 },
        ],
      } satisfies ExportOrder,
    ]);
    expect(csv).toContain(`"'=HYPERLINK(""http://x"")"`);
    const [head = [], row = []] = parseCsv(csv.replace('\uFEFF', ''));
    expect(Object.fromEntries(head.map((h, i) => [h, row[i]]))).toMatchObject({
      Order: 'AR-10482',
      Date: '2026-12-10 15:12',
      Status: 'Pending',
      Phone: '01712-345678',
      Items: 'Chili Powder 250g (AM-SP-001) x 2; Salt 1kg (S) x 1',
      Units: '3',
      Total: '798',
      'Customer note': 'বিকেল ৫টার পর, "call"\nfirst',
    });
  });
});

describe('routes', () => {
  const app = createApp();
  const P = '/api/v1/admin/orders';

  it('need a login; both roles may use them', async () => {
    for (const path of ['', '/export', '/invoices?orderNos=AR-10482']) {
      expect((await request(app).get(P + path)).status).toBe(401);
    }
    expect((await request(app).post(`${P}/bulk`).send({})).status).toBe(401);
    expect((await request(app).patch(`${P}/AR-10482/status`).send({})).status).toBe(401);
    for (const role of ['OWNER', 'STORE_MANAGER'] as const) {
      const cookie = await staffCookie(role);
      expect((await request(app).get(`${P}?tab=x`).set('Cookie', cookie)).status).toBe(400);
    }
  });

  it('check what is sent', async () => {
    const cookie = await staffCookie('STORE_MANAGER');
    const bulk = (body: object) => request(app).post(`${P}/bulk`).set('Cookie', cookie).send(body);
    const nos = Array.from({ length: 51 }, (_, i) => `AR-${String(20000 + i)}`);
    for (const body of [
      { orderNos: [], action: 'confirm', sendSms: true },
      { orderNos: nos, action: 'confirm', sendSms: true },
      { orderNos: ['AR-10482'], action: 'cancel', sendSms: true },
      { orderNos: ['AR-10482'], action: 'ship', sendSms: true },
      { orderNos: ['x'], action: 'confirm', sendSms: true },
      { orderNos: ['AR-10482'], action: 'confirm' },
    ]) {
      expect((await bulk(body)).status).toBe(400);
    }
    const get = (q: string) => request(app).get(`${P}/${q}`).set('Cookie', cookie);
    expect((await get('invoices?orderNos=')).status).toBe(400);
    expect((await get(`invoices?orderNos=${nos.join(',')}`)).status).toBe(400);
    expect((await get('export?from=2026-13-01')).status).toBe(400);
  });
});
