import request from 'supertest';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { createApp } from '../../app.js';
import type { OrderStatus, PrismaClient } from '../../generated/prisma/client.js';
import { resetFakeDb } from '../../test/fake-auth-db.js';
import { staffCookie } from '../../test/staff-login.js';
import { sendSms } from '../messaging/sms.service.js';
import { consignmentOf } from './admin-order-page.service.js';
import { type AdminRow, toRow } from './admin-orders.service.js';
import {
  BulkConsignmentsBody,
  CreateConsignmentBody,
  EditConsignmentBody,
} from './consignments.schemas.js';
import { createConsignment, createConsignments, editConsignment } from './consignments.service.js';
import type { ParcelData, StatusChange } from './orders.repository.js';

vi.mock('../../lib/logger.js', () => import('../../test/logger-mock.js'));
vi.mock('../../lib/prisma.js', async () => ({
  prisma: (await import('../../test/fake-auth-db.js')).fakeDb,
}));
vi.mock('../messaging/sms.service.js', () => ({ sendSms: vi.fn(() => Promise.resolve()) }));
vi.mock('../content/store-info.service.js', () => ({
  getStoreInfo: () => Promise.resolve({ hotline: null }),
}));
// The page that is returned is checked against MySQL, not here.
vi.mock('./admin-order-page.service.js', async (orig) => ({
  ...(await orig<object>()),
  orderPage: (_db: unknown, orderNo: string) => Promise.resolve({ orderNo }),
}));

const orders = new Map<string, AdminRow>();
const notes: string[] = [];
/** Someone else changes this order at the last moment. */
let racing = '';
vi.mock('./orders.repository.js', () => {
  class TrackingCodeTaken extends Error {}
  const save = (id: number, from: OrderStatus, data: Partial<AdminRow>, note: string) => {
    const row = [...orders.values()].find((o) => o.id === id);
    if (row?.status !== from || row.orderNo === racing) return Promise.resolve(false);
    const taken = [...orders.values()].some(
      (o) =>
        o !== row &&
        data.trackingCode != null &&
        o.trackingCode === data.trackingCode &&
        o.courierCode === data.courierCode,
    );
    if (taken) return Promise.reject(new TrackingCodeTaken());
    Object.assign(row, data);
    notes.push(note);
    return Promise.resolve(true);
  };
  return {
    TrackingCodeTaken,
    ordersRepository: {
      changeStatus: (_db: unknown, c: StatusChange) => {
        const { courierCode = null, courierName = null, trackingCode = null, codAmount = null } = c;
        const data = { status: c.to, courierCode, courierName, trackingCode, codAmount };
        return save(c.orderId, c.from, data, c.reason ?? '');
      },
      changeParcel: (_db: unknown, id: number, _staff: number, p: ParcelData, note: string) =>
        save(id, 'SHIPPED', p, note),
    },
  };
});
const copy = (row: AdminRow | undefined) => Promise.resolve(row ? { ...row } : null);
const db = {
  order: {
    findUnique: ({ where }: { where: { orderNo: string } }) => copy(orders.get(where.orderNo)),
    findFirst: ({ where }: { where: { courierCode: string; trackingCode: string } }) =>
      copy(
        [...orders.values()].find(
          (o) => o.courierCode === where.courierCode && o.trackingCode === where.trackingCode,
        ),
      ),
  },
} as unknown as PrismaClient;

const add = (id: number, status: OrderStatus, over: Partial<AdminRow> = {}): AdminRow => {
  const row: AdminRow = {
    id,
    orderNo: `AR-1000${String(id)}`,
    createdAt: new Date('2026-12-10T09:00:00Z'),
    receivedAt: new Date('2026-12-10T09:00:00Z'),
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
    items: [{ quantity: 1 }],
    ...over,
  };
  orders.set(row.orderNo ?? '', row);
  return row;
};
const PAID = { paymentMethod: 'CARD', paymentStatus: 'PAID' } as const;
const sms = vi.mocked(sendSms);
const send = (body: object = {}, orderNo = 'AR-10001') =>
  createConsignment(
    db,
    7,
    orderNo,
    CreateConsignmentBody.parse({
      courier: 'PATHAO',
      trackingCode: 'CN-1',
      codAmount: 798,
      sendSms: true,
      ...body,
    }),
  ).catch((e: unknown) => e);

beforeEach(() => {
  resetFakeDb();
  orders.clear();
  notes.length = 0;
  racing = '';
  sms.mockReset().mockResolvedValue();
});

describe('one order', () => {
  it('gets its parcel, becomes SHIPPED, and the customer is told', async () => {
    const row = add(1, 'CONFIRMED');
    expect(await send()).toEqual({ order: { orderNo: 'AR-10001' }, sms: 'SENT' });
    expect(row).toMatchObject({
      status: 'SHIPPED',
      courierCode: 'PATHAO',
      courierName: 'Pathao',
      trackingCode: 'CN-1',
      codAmount: 79800,
    });
    expect(notes).toEqual(['Pathao · CN-1 · COD ৳798']);
    expect(sms).toHaveBeenCalledWith(
      '01712345678',
      'AR Mart: your order AR-10001 is on its way (Pathao, CN-1). Please keep Tk 798 ready.',
    );
  });

  it('never gets two parcels, also with two clicks at once', async () => {
    add(1, 'PACKED');
    const answers = await Promise.all([send(), send({ trackingCode: 'CN-2' })]);
    expect(answers.filter((a) => a instanceof Error)).toHaveLength(1);
    expect(await send({ trackingCode: 'CN-3' })).toMatchObject({
      status: 409,
      details: { reason: 'ALREADY_SENT', status: 'SHIPPED' },
    });
    expect(notes).toHaveLength(1);
    expect(sms).toHaveBeenCalledTimes(1);
  });

  it('must be confirmed first, and not be cancelled or unpaid', async () => {
    const reasons = [];
    for (const status of ['PENDING', 'CANCELLED', 'AWAITING_PAYMENT', 'DELIVERED'] as const) {
      add(1, status);
      reasons.push(((await send()) as { details: { reason: string } }).details.reason);
    }
    expect(reasons).toEqual(['NOT_CONFIRMED', 'NOT_POSSIBLE', 'NOT_POSSIBLE', 'ALREADY_SENT']);
    expect(await send({}, 'AR-10009')).toMatchObject({ status: 404 });
  });

  it('COD: at most the total, 0 when paid; the SMS names what the courier collects', async () => {
    add(1, 'CONFIRMED');
    add(2, 'CONFIRMED', PAID);
    expect(await send({ codAmount: 798.01 })).toMatchObject({
      message: 'The COD amount can be at most ৳798',
    });
    expect(await send({ codAmount: 1 }, 'AR-10002')).toMatchObject({
      message: 'This order is already paid: the COD amount must be 0',
    });
    await send({ codAmount: 298 });
    await send({ codAmount: 0, trackingCode: 'CN-2' }, 'AR-10002');
    expect(sms.mock.calls.map((c) => c[1].split(').')[1])).toEqual([
      ' Please keep Tk 298 ready.',
      '',
    ]);
  });

  it('a code belongs to one order of a courier', async () => {
    add(1, 'CONFIRMED');
    const second = add(2, 'CONFIRMED');
    await send();
    expect(await send({}, 'AR-10002')).toMatchObject({
      status: 409,
      message: 'This tracking code already belongs to AR-10001',
    });
    expect(second.status).toBe('CONFIRMED');
    expect(await send({ courier: 'REDX' }, 'AR-10002')).toMatchObject({ sms: 'SENT' });
  });

  it('own delivery has no code', async () => {
    const row = add(1, 'CONFIRMED');
    await send({ courier: 'OWN', trackingCode: ' ' });
    expect(row).toMatchObject({ courierName: 'AR Mart delivery', trackingCode: null });
    expect(sms.mock.calls[0]?.[1]).toContain('is on its way (AR Mart delivery).');
  });
});

describe('correcting', () => {
  const edit = (body: object = {}) =>
    editConsignment(
      db,
      7,
      'AR-10001',
      EditConsignmentBody.parse({
        courier: 'PATHAO',
        trackingCode: 'CN-9',
        codAmount: 798,
        ...body,
      }),
    ).catch((e: unknown) => e);

  it('changes and logs it once, without SMS', async () => {
    const row = add(1, 'SHIPPED', { courierName: 'Delivery partner', trackingCode: 'CN-1' });
    await edit();
    await edit();
    expect(row).toMatchObject({ courierCode: 'PATHAO', trackingCode: 'CN-9', status: 'SHIPPED' });
    expect(notes).toEqual(['Pathao · CN-9 · COD ৳798']);
    expect(sms).not.toHaveBeenCalled();
  });

  it('only while the courier has it, with the same rules', async () => {
    const row = add(1, 'SHIPPED');
    add(2, 'SHIPPED', { courierCode: 'PATHAO', trackingCode: 'CN-2' });
    expect(await edit({ trackingCode: 'CN-2' })).toMatchObject({
      details: { reason: 'CODE_USED' },
    });
    expect(await edit({ codAmount: 900 })).toMatchObject({ details: { reason: 'COD_TOO_HIGH' } });
    for (const status of ['CONFIRMED', 'DELIVERED'] as const) {
      row.status = status;
      expect(await edit()).toMatchObject({ status: 409, details: { status } });
    }
    expect(notes).toEqual([]);
  });
});

describe('several orders', () => {
  it('sends what is possible and says what is wrong with the rest', async () => {
    add(1, 'CONFIRMED');
    add(2, 'PENDING');
    add(3, 'PACKED', PAID);
    add(4, 'CONFIRMED');
    add(5, 'CONFIRMED');
    add(6, 'SHIPPED', { courierCode: 'REDX', trackingCode: 'CN-5' });
    racing = 'AR-10004';
    sms.mockRejectedValueOnce(new Error('down'));
    const r = await createConsignments(
      db,
      7,
      BulkConsignmentsBody.parse({
        courier: 'REDX',
        sendSms: true,
        orders: [1, 2, 3, 4, 5, 9].map((n) => ({
          orderNo: `AR-1000${String(n)}`,
          trackingCode: `CN-${String(n)}`,
          codAmount: n === 3 ? 0 : 798,
        })),
      }),
    );
    expect(r.done).toEqual(['AR-10001', 'AR-10003']);
    expect(r.smsFailed).toEqual(['AR-10001']);
    expect(r.failed.map((f) => [f.orderNo, f.reason, f.status])).toEqual([
      ['AR-10002', 'NOT_CONFIRMED', 'PENDING'],
      ['AR-10004', 'JUST_CHANGED', 'CONFIRMED'],
      ['AR-10005', 'CODE_USED', 'CONFIRMED'],
      ['AR-10009', 'NOT_FOUND', null],
    ]);
  });

  it('a wrong form names the field and sends nothing', () => {
    const paths = (courier: string, orders: object[]) =>
      BulkConsignmentsBody.safeParse({
        courier,
        sendSms: false,
        orders: orders.map((o) => ({ codAmount: 0, ...o })),
      }).error?.issues.map((i) => i.path.join('.'));
    expect(
      paths('REDX', [
        { orderNo: 'AR-10001', trackingCode: 'cn-1' },
        { orderNo: 'AR-10002' },
        { orderNo: 'AR-10001', trackingCode: 'CN-1' },
      ]),
    ).toEqual(['orders.1.trackingCode', 'orders.2.orderNo', 'orders.2.trackingCode']);
    expect(paths('OWN', [{ orderNo: 'AR-10001', trackingCode: 'CN-1' }])).toHaveLength(1);
    expect(paths('OWN', [{ orderNo: 'AR-10001' }])).toBeUndefined();
    expect(paths('REDX', [])).toEqual(['orders']);
    for (const trackingCode of ['a b', 'কোড', 'x', 'C'.repeat(41)]) {
      expect(paths('REDX', [{ orderNo: 'AR-10001', trackingCode }])).toHaveLength(1);
    }
  });
});

describe('what the pages show', () => {
  it('the amount to fill in, and when a parcel can be made or changed', () => {
    const view = (status: OrderStatus, over: Partial<AdminRow> = {}) => {
      const { canCreate, canEdit, codDue, saved } = consignmentOf(add(1, status, over));
      return [canCreate, canEdit, codDue, saved];
    };
    expect(view('PENDING')).toEqual([false, false, 798, null]);
    expect(view('PACKED', PAID)).toEqual([true, false, 0, null]);
    expect(view('CANCELLED')).toEqual([false, false, 0, null]);
    const parcel = { courierCode: 'OWN', courierName: 'AR Mart delivery', codAmount: 29800 };
    expect(view('SHIPPED', parcel)).toEqual([
      false,
      true,
      798,
      { courier: 'OWN', name: 'Own delivery', trackingCode: null, codAmount: 298 },
    ]);
    const old = { courierName: 'Delivery partner', trackingCode: 'CN-88213', ...PAID };
    expect(view('SHIPPED', old)[3]).toEqual({
      courier: null,
      name: 'Delivery partner',
      trackingCode: 'CN-88213',
      codAmount: null,
    });
    expect(toRow(add(1, 'CONFIRMED'))).toMatchObject({ canSendToCourier: true, codDue: 798 });
  });
});

describe('routes', () => {
  const app = createApp();
  const P = '/api/v1/admin';

  it('need a login and correct input', async () => {
    expect((await request(app).get(`${P}/couriers`)).status).toBe(401);
    expect((await request(app).post(`${P}/orders/consignments`).send({})).status).toBe(401);
    for (const method of ['post', 'patch'] as const) {
      const call = () => request(app)[method](`${P}/orders/AR-10001/consignment`);
      expect((await call().send({})).status).toBe(401);
      const cookie = await staffCookie('STORE_MANAGER');
      const body = { courier: 'DHL', trackingCode: 'CN-1', codAmount: -1, sendSms: true };
      expect((await call().set('Cookie', cookie).send(body)).status).toBe(400);
    }
    const res = await request(app)
      .get(`${P}/couriers`)
      .set('Cookie', await staffCookie('STORE_MANAGER'));
    expect(res.body.data).toEqual([
      { code: 'STEADFAST', name: 'Steadfast', needsTrackingCode: true },
      { code: 'PATHAO', name: 'Pathao', needsTrackingCode: true },
      { code: 'REDX', name: 'RedX', needsTrackingCode: true },
      { code: 'OWN', name: 'Own delivery', needsTrackingCode: false },
    ]);
  });
});
