import { beforeEach, describe, expect, it, vi } from 'vitest';

import { fakeDb, resetFakeDb } from '../../test/fake-auth-db.js';
import { notifyNewOrder, notifyStock, stockEvent } from './notifications.events.js';
import type { NotificationRow } from './notifications.repository.js';
import { toNotification } from './notifications.schemas.js';
import { readSearch } from './search.service.js';

vi.mock('../../lib/logger.js', () => import('../../test/logger-mock.js'));

beforeEach(() => {
  resetFakeDb();
});

describe('stock notifications', () => {
  it('only when a limit is crossed', () => {
    expect(stockEvent(25, 21, 20)).toBeNull();
    expect(stockEvent(21, 20, 20)).toBe('LOW_STOCK');
    expect(stockEvent(20, 19, 20)).toBeNull();
    expect(stockEvent(3, 0, 20)).toBe('OUT_OF_STOCK');
    expect(stockEvent(50, 0, 20)).toBe('OUT_OF_STOCK');
    expect(stockEvent(0, 0, 20)).toBeNull();
    expect(stockEvent(2, 0, 0)).toBe('OUT_OF_STOCK');
  });

  it('compares with the stock before the order; pre-orders that took nothing are ignored', async () => {
    const rows = [
      { id: 1, stock: 18, lowStockThreshold: 20 },
      { id: 2, stock: 18, lowStockThreshold: 20 },
      { id: 3, stock: 0, lowStockThreshold: 20 },
    ];
    const tx = {
      adminNotification: fakeDb.adminNotification,
      productVariant: {
        findMany: ({ where }: { where: { id: { in: number[] } } }) =>
          Promise.resolve(rows.filter((r) => where.id.in.includes(r.id))),
      },
    } as unknown as Parameters<typeof notifyStock>[0];
    await notifyStock(tx, 483, [
      { variantId: 1, taken: 3 },
      { variantId: 2, taken: 1 },
      { variantId: 3, taken: 0 },
    ]);
    expect(fakeDb.adminNotification.rows()).toMatchObject([
      { type: 'LOW_STOCK', eventKey: 'stock:1:order:483', variantId: 1, stock: 18 },
    ]);
  });
});

it('the same order cannot be announced twice', async () => {
  const tx = fakeDb as unknown as Parameters<typeof notifyNewOrder>[0];
  await notifyNewOrder(tx, 483);
  await expect(notifyNewOrder(tx, 483)).rejects.toMatchObject({ code: 'P2002' });
});

it('sends money in Taka and only the part that belongs to the type', () => {
  const row: NotificationRow = {
    id: 1,
    type: 'NEW_ORDER',
    stock: null,
    createdAt: new Date('2026-12-19T08:00:00Z'),
    reads: [],
    order: { orderNo: 'AR-10482', name: 'Rahima Akter', total: 79800 },
    variant: null,
    review: null,
  };
  expect(toNotification(row)).toEqual({
    id: 1,
    type: 'NEW_ORDER',
    isRead: false,
    createdAt: '2026-12-19T08:00:00.000Z',
    order: { orderNo: 'AR-10482', customerName: 'Rahima Akter', total: 798 },
    stock: null,
    review: null,
  });
});

describe('reading the search text', () => {
  it.each(['AR-10482', '#AR-10482', 'ar 10482', 'ar10482', '10482', '#10482'])(
    'order number: %s',
    (q) => {
      expect(readSearch(q).orderNo).toBe('AR-10482');
    },
  );
  it.each(['01712345678', '+880 1712-345678', '8801712345678', '+880 01712 345678'])(
    'phone: %s',
    (q) => {
      expect(readSearch(q).phone).toBe('01712345678');
    },
  );
  it('names and SKUs are neither; % and _ are taken literally', () => {
    expect(readSearch('AM-SP-001')).toEqual({ orderNo: null, phone: null, words: ['AM-SP-001'] });
    expect(readSearch('মরিচ গুঁড়া').words).toEqual(['মরিচ', 'গুঁড়া']);
    expect(readSearch('50%_').words).toEqual(['50\\%\\_']);
  });
});
