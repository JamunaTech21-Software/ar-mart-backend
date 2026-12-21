import { beforeEach, describe, expect, it, vi } from 'vitest';

import type { PrismaClient } from '../../generated/prisma/client.js';
import { fakeCardGateway, resetFakeStripe, stripeState } from '../../test/fake-payments.js';
import type * as CardGatewayModule from '../payments/card-gateway.js';
import { LogCallBody, RefundBody } from './admin-order-page.schemas.js';
import {
  callState,
  type Extra,
  internalLog,
  refundOrder,
  staffTimeline,
} from './admin-order-page.service.js';
import { AdminStatusBody } from './admin-orders.schemas.js';
import { buildTimeline } from './order-progress.js';

vi.mock('../../lib/logger.js', () => import('../../test/logger-mock.js'));
vi.mock('../payments/card-gateway.js', async (orig) => ({
  ...(await orig<typeof CardGatewayModule>()),
  cardGateway: () => fakeCardGateway(),
}));

vi.mock('../checkout/checkout.repository.js', () => ({
  checkoutRepository: { findByOrderNo: () => Promise.resolve(null) },
  OrderConflict: Error,
}));

const SUMAIYA = { id: 7, name: 'Sumaiya' };
const at = (minute: number) => new Date(Date.UTC(2026, 11, 10, 9, minute));
let nextId = 1;
const entry = (over: Partial<Extra['history'][number]>): Extra['history'][number] => ({
  id: nextId++,
  status: 'PENDING',
  kind: 'STATUS',
  callResult: null,
  note: null,
  createdAt: at(nextId),
  adminUser: null,
  ...over,
});

describe('timeline and log', () => {
  const history = [
    entry({ note: 'Order placed' }),
    entry({ kind: 'CALL', callResult: 'NO_ANSWER', adminUser: { id: 3, name: 'Karim' } }),
    entry({ kind: 'CALL', callResult: 'CONFIRMED', adminUser: SUMAIYA }),
    entry({ status: 'CONFIRMED', adminUser: SUMAIYA }),
    entry({ status: 'CANCELLED', adminUser: SUMAIYA, note: 'Out of stock' }),
    entry({ status: 'CANCELLED', kind: 'NOTE', note: 'Customer is angry', adminUser: SUMAIYA }),
  ];

  it('say who did each step and why; notes are not steps', () => {
    const steps = buildTimeline(
      'CANCELLED',
      at(0),
      history.filter((h) => h.kind === 'STATUS'),
    ).map((s) => ({ ...s, at: s.at?.toISOString() ?? null }));
    expect(staffTimeline(steps, history).map((s) => [s.step, s.by, s.note])).toEqual([
      ['PLACED', { type: 'CUSTOMER', name: null }, null],
      ['CONFIRMED', { type: 'STAFF', name: 'Sumaiya' }, null],
      ['CANCELLED', { type: 'STAFF', name: 'Sumaiya' }, 'Out of stock'],
    ]);
    expect(internalLog(history).map((l) => [l.kind, l.by?.name, l.text])).toEqual([
      ['CALL', 'Karim', null],
      ['CALL', 'Sumaiya', null],
      ['NOTE', 'Sumaiya', 'Customer is angry'],
    ]);
  });

  it('an unpaid order cancelled by the system has no staff name; later steps are empty', () => {
    const h = [entry({}), entry({ status: 'CANCELLED', note: 'Cancelled: not paid in time' })];
    const t = (status: 'CANCELLED' | 'PENDING') =>
      staffTimeline(
        buildTimeline(status, at(0), h).map((s) => ({ ...s, at: s.at?.toISOString() ?? null })),
        h,
      );
    expect(t('CANCELLED').at(-1)?.by).toEqual({ type: 'SYSTEM', name: null });
    expect(t('PENDING').at(-1)).toMatchObject({ step: 'DELIVERED', at: null, by: null });
  });

  it('"Assigned to Sumaiya · call attempt 2 of 3"', () => {
    expect(callState(history)).toEqual({
      attempts: 2,
      planned: 3,
      assignedTo: SUMAIYA,
      lastResult: 'CONFIRMED',
    });
    expect(callState([])).toMatchObject({ attempts: 0, assignedTo: null, lastResult: null });
  });
});

describe('what may be sent', () => {
  it('only what fits together', () => {
    const call = (b: object) => LogCallBody.safeParse({ attempt: 1, ...b }).success;
    expect(call({ result: 'CONFIRMED', confirmOrder: true, sendSms: true })).toBe(true);
    expect(call({ result: 'NO_ANSWER', confirmOrder: true })).toBe(false);
    expect(call({ result: 'CONFIRMED', sendSms: true })).toBe(false);
    expect(RefundBody.safeParse({ amount: 798, byHand: true }).success).toBe(false);
    expect(RefundBody.safeParse({ amount: 798, byHand: true, note: 'bKash' }).success).toBe(true);
    const move = (status: string) =>
      AdminStatusBody.safeParse({ from: 'SHIPPED', status, sendSms: false, restock: true }).success;
    expect([move('RETURNED'), move('DELIVERED')]).toEqual([true, false]);
  });
});

describe('refund', () => {
  const order = {
    id: 1,
    status: 'CANCELLED',
    total: 79800,
    paymentStatus: 'PAID',
    payments: [{ intentId: 'pi_1' }] as { intentId: string }[],
  };
  const kinds: unknown[] = [];
  let saveFails = false;
  const tx = {
    order: {
      updateMany: () => {
        if (saveFails) return Promise.reject(new Error('database is gone'));
        if (order.paymentStatus !== 'PAID') return Promise.resolve({ count: 0 });
        order.paymentStatus = 'REFUNDED';
        return Promise.resolve({ count: 1 });
      },
    },
    payment: { update: () => Promise.resolve({}) },
    orderStatusHistory: {
      create: ({ data }: { data: { kind: string; note: string | null } }) => {
        kinds.push([data.kind, data.note]);
        return Promise.resolve({});
      },
    },
  };
  const db = {
    // The page that is returned at the end is checked against MySQL, not here.
    order: {
      findUnique: ({ select }: { select: object }) =>
        Promise.resolve('history' in select ? null : { ...order }),
    },
    $transaction: (work: (t: typeof tx) => Promise<unknown>) => work(tx),
  } as unknown as PrismaClient;
  const refund = (body: object = {}) =>
    refundOrder(db, 7, 'AR-10001', { amount: 798, byHand: false, ...body }).catch(
      (e: unknown) => e,
    );

  beforeEach(() => {
    resetFakeStripe();
    Object.assign(order, {
      status: 'CANCELLED',
      paymentStatus: 'PAID',
      payments: [{ intentId: 'pi_1' }],
    });
    kinds.length = 0;
    saveFails = false;
  });

  it('goes to the card once', async () => {
    await refund();
    expect([...stripeState.refunded]).toEqual(['pi_1']);
    expect(kinds).toEqual([['REFUND', 'To the card']]);
    expect(await refund()).toMatchObject({
      status: 409,
      message: 'This order is already refunded',
    });
    expect(kinds).toHaveLength(1);
  });

  it('two clicks at once refund and record it once', async () => {
    const answers = await Promise.all([refund(), refund()]);
    expect(
      answers.filter((a) => (a as Error).message === 'This order is already refunded'),
    ).toHaveLength(1);
    expect(kinds).toHaveLength(1);
  });

  it('refused or unreachable: the order stays paid', async () => {
    stripeState.refuseRefund = true;
    expect(await refund()).toMatchObject({ status: 409 });
    stripeState.refuseRefund = false;
    stripeState.down = true;
    expect(await refund()).toMatchObject({ status: 503 });
    stripeState.down = false;
    stripeState.configured = false;
    expect(await refund()).toMatchObject({ status: 503 });
    expect([order.paymentStatus, kinds]).toEqual(['PAID', []]);
  });

  it('refunded at Stripe but not saved: trying again only saves', async () => {
    saveFails = true;
    expect(await refund()).toMatchObject({ message: 'database is gone' });
    saveFails = false;
    await refund();
    expect([order.paymentStatus, stripeState.refunded.size]).toEqual(['REFUNDED', 1]);
  });

  it('by hand is only recorded, and needed when there was no card payment', async () => {
    order.payments = [];
    expect(await refund()).toMatchObject({ status: 400 });
    await refund({ byHand: true, note: 'bKash 9A7B' });
    expect([kinds, stripeState.refunded.size]).toEqual([[['REFUND', 'bKash 9A7B']], 0]);
  });

  it('only finished, paid orders and the exact amount', async () => {
    expect(await refund({ amount: 700 })).toMatchObject({ status: 409 });
    order.status = 'DELIVERED';
    expect(await refund()).toMatchObject({ status: 409 });
    Object.assign(order, { status: 'RETURNED', paymentStatus: 'UNPAID' });
    expect(await refund()).toMatchObject({ status: 409, message: 'This order was not paid' });
    expect(stripeState.refunded.size).toBe(0);
  });
});
