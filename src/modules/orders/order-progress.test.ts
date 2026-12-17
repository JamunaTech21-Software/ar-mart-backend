import { describe, expect, it } from 'vitest';

import type { OrderStatus } from '../../generated/prisma/client.js';
import { ORDER_STATUSES } from '../checkout/checkout.schemas.js';
import {
  buildTimeline,
  canMove,
  expectedDeliveryOn,
  ORDER_FILTERS,
  receivedAt,
} from './order-progress.js';
import { normalizeOrderNo } from './orders.schemas.js';

const t = (time: string) => new Date(`2026-12-${time}:00+06:00`);
const h = (...entries: [OrderStatus, string][]) =>
  entries.map(([status, time]) => ({ status, createdAt: t(time) }));
const show = (status: OrderStatus, history: ReturnType<typeof h>) =>
  buildTimeline(status, t('10T11:05'), history).map(
    (s) => `${s.step} ${s.state}${s.at ? '' : ' -'}`,
  );

describe('timeline', () => {
  it('new order: phone confirmation is next (PDF 06, 14)', () => {
    expect(show('PENDING', h(['PENDING', '10T11:05']))).toEqual([
      'PLACED DONE',
      'CONFIRMED CURRENT -',
      'PACKED UPCOMING -',
      'SHIPPED UPCOMING -',
      'DELIVERED UPCOMING -',
    ]);
  });

  it('with the courier: SHIPPED is the orange step (PDF 07)', () => {
    const history = h(
      ['PENDING', '10T11:05'],
      ['CONFIRMED', '10T11:40'],
      ['PACKED', '10T14:10'],
      ['SHIPPED', '10T16:30'],
    );
    expect(show('SHIPPED', history)).toEqual([
      'PLACED DONE',
      'CONFIRMED DONE',
      'PACKED DONE',
      'SHIPPED CURRENT',
      'DELIVERED UPCOMING -',
    ]);
    expect(buildTimeline('SHIPPED', t('10T11:05'), history)[1]?.at).toEqual(t('10T11:40'));
  });

  it('delivered: all done; a skipped step has no time', () => {
    const history = h(['PENDING', '10T11:05'], ['SHIPPED', '10T16:30'], ['DELIVERED', '11T10:00']);
    expect(show('DELIVERED', history)).toEqual([
      'PLACED DONE',
      'CONFIRMED DONE -',
      'PACKED DONE -',
      'SHIPPED DONE',
      'DELIVERED DONE',
    ]);
  });

  it('card order waiting for payment: not received yet', () => {
    expect(show('AWAITING_PAYMENT', h(['AWAITING_PAYMENT', '10T11:05'])).slice(0, 2)).toEqual([
      'PLACED CURRENT -',
      'CONFIRMED UPCOMING -',
    ]);
  });

  it('cancelled and returned: only what happened', () => {
    expect(
      show(
        'CANCELLED',
        h(['PENDING', '10T11:05'], ['CONFIRMED', '10T12:00'], ['CANCELLED', '10T13:00']),
      ),
    ).toEqual(['PLACED DONE', 'CONFIRMED DONE', 'CANCELLED DONE']);
    expect(
      show(
        'RETURNED',
        h(['PENDING', '10T11:05'], ['SHIPPED', '10T12:00'], ['RETURNED', '12T13:00']),
      ),
    ).toEqual(['PLACED DONE', 'SHIPPED DONE', 'RETURNED DONE']);
  });

  it('a card order counts as received when it was paid', () => {
    const history = h(['AWAITING_PAYMENT', '10T23:50'], ['PENDING', '11T00:10']);
    expect(receivedAt(t('10T23:50'), history)).toEqual(t('11T00:10'));
  });
});

describe('expected delivery date', () => {
  const on = (status: OrderStatus, placed: string, etaDays: number, hasPreorder = false) =>
    expectedDeliveryOn({
      status,
      createdAt: t(placed),
      history: h(['PENDING', placed]),
      etaDays,
      hasPreorder,
    });

  it('counts from the Bangladesh day, also around midnight and at the end of the month', () => {
    expect(on('PENDING', '10T11:05', 1)).toBe('2026-12-11'); // PDF 07
    expect(on('SHIPPED', '10T00:30', 1)).toBe('2026-12-11'); // still 9 Dec in UTC
    expect(on('PENDING', '10T23:30', 1)).toBe('2026-12-11');
    expect(on('PACKED', '30T12:00', 3)).toBe('2027-01-02');
  });

  it('nothing to expect: unpaid, finished, or with a pre-order item', () => {
    for (const s of ['AWAITING_PAYMENT', 'DELIVERED', 'CANCELLED', 'RETURNED'] as const) {
      expect(on(s, '10T11:05', 1)).toBeNull();
    }
    expect(on('PENDING', '10T11:05', 1, true)).toBeNull();
  });
});

describe('status changes', () => {
  it('forward only; cancel before the courier has it; return after that', () => {
    expect(canMove('PENDING', 'CONFIRMED')).toBe(true);
    expect(canMove('PENDING', 'SHIPPED')).toBe(true);
    expect(canMove('SHIPPED', 'PACKED')).toBe(false);
    expect(canMove('PACKED', 'PACKED')).toBe(false);
    expect(canMove('PACKED', 'CANCELLED')).toBe(true);
    expect(canMove('SHIPPED', 'CANCELLED')).toBe(false);
    expect(canMove('SHIPPED', 'RETURNED')).toBe(true);
    expect(canMove('PENDING', 'RETURNED')).toBe(false);
    for (const end of ['CANCELLED', 'RETURNED', 'AWAITING_PAYMENT'] as const) {
      expect(canMove(end, 'CONFIRMED')).toBe(false);
      expect(canMove(end, 'CANCELLED')).toBe(false);
    }
  });
});

describe('order number as typed', () => {
  it('accepts the usual ways, refuses the rest', () => {
    for (const ok of ['#AR-10480', 'AR-10480', ' ar 10480 ', '10480', 'ar10480', '# 10480']) {
      expect(normalizeOrderNo(ok)).toBe('AR-10480');
    }
    for (const bad of ['', 'AR-', '123', 'XX-10480', '10480; DROP', 'AR-12345678901']) {
      expect(normalizeOrderNo(bad)).toBeNull();
    }
  });
});

describe('My orders tabs', () => {
  it('every status is in exactly one tab', () => {
    const tabs = [...ORDER_FILTERS.ongoing, ...ORDER_FILTERS.completed, ...ORDER_FILTERS.cancelled];
    expect([...tabs].sort()).toEqual([...ORDER_STATUSES].sort());
  });
});
