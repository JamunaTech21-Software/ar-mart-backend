import request from 'supertest';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { createApp } from '../../app.js';
import type { PrismaClient } from '../../generated/prisma/client.js';
import { resetFakeDb } from '../../test/fake-auth-db.js';
import { staffCookie } from '../../test/staff-login.js';
import { bulkProducts, missingForPublish, toRow } from './admin-products.service.js';

vi.mock('../../lib/logger.js', () => import('../../test/logger-mock.js'));
vi.mock('../../lib/prisma.js', async () => ({
  prisma: (await import('../../test/fake-auth-db.js')).fakeDb,
}));

type Row = Parameters<typeof toRow>[0];
const size = (id: number, over: object = {}) => ({
  id,
  sku: `SKU-${String(id)}`,
  labelBn: '২৫০ গ্রাম',
  labelEn: '250g',
  price: 18000,
  compareAtPrice: null,
  stock: 100,
  lowStockThreshold: 20,
  ...over,
});
const product = (over: Partial<Row> = {}): Row => ({
  id: 1,
  slug: 'chili',
  nameBn: 'মরিচ',
  nameEn: 'Chili',
  status: 'DRAFT',
  updatedAt: new Date('2026-12-20T00:00:00Z'),
  defaultVariantId: 2,
  category: { id: 2, slug: 'ground', nameBn: 'গ', nameEn: 'Ground', parent: null },
  images: [{ path: 'products/a.jpg' }],
  variants: [size(1, { stock: 0 }), size(2, { compareAtPrice: 21050, stock: 18 })],
  ...over,
});

describe('product rows', () => {
  it('show the default size first, prices in Taka, never the cost', () => {
    const row = toRow(product());
    expect(row.sizes.map((s) => [s.id, s.isDefault, s.stockStatus])).toEqual([
      [2, true, 'LOW_STOCK'],
      [1, false, 'OUT_OF_STOCK'],
    ]);
    expect(row.sizes[0]).toMatchObject({ price: 180, compareAtPrice: 210.5 });
    expect(row.imageUrl).toBe('http://localhost:4100/uploads/products/a.jpg');
    expect(row.missing).toEqual([]);
  });

  it('say what is missing before publishing', () => {
    expect(missingForPublish(product({ images: [], nameBn: ' ' }))).toEqual(['nameBn', 'image']);
    expect(missingForPublish(product({ defaultVariantId: null }))).toEqual(['price']);
    expect(missingForPublish(product({ variants: [size(2, { price: 0 })] }))).toEqual(['price']);
    expect(toRow(product({ variants: [], images: [] }))).toMatchObject({
      sizes: [],
      imageUrl: null,
      missing: ['image', 'price'],
    });
  });
});

describe('several products together', () => {
  const tx = {
    $queryRaw: vi.fn(() => Promise.resolve([])),
    product: {
      findMany: vi.fn(() => Promise.resolve([product(), product({ id: 3, images: [] })])),
      updateMany: vi.fn(() => Promise.resolve({ count: 1 })),
      deleteMany: vi.fn(() => Promise.resolve({ count: 2 })),
    },
  };
  const db = { $transaction: (fn: (t: typeof tx) => unknown) => fn(tx) } as unknown as PrismaClient;
  beforeEach(() => vi.clearAllMocks());

  it('publish the complete ones and report the others', async () => {
    const now = new Date();
    expect(await bulkProducts(db, { ids: [1, 3, 9], action: 'publish' }, now)).toEqual({
      done: [1],
      failed: [
        { id: 3, nameEn: 'Chili', reason: 'INCOMPLETE', missing: ['image'] },
        { id: 9, nameEn: null, reason: 'NOT_FOUND', missing: [] },
      ],
    });
    expect(tx.product.updateMany).toHaveBeenCalledWith({
      where: { id: { in: [1] }, publishedAt: null },
      data: { publishedAt: now },
    });
  });

  it('unpublish and delete incomplete ones too', async () => {
    for (const action of ['unpublish', 'delete'] as const) {
      expect((await bulkProducts(db, { ids: [1, 3], action })).done).toEqual([1, 3]);
    }
    expect(tx.product.deleteMany).toHaveBeenCalledTimes(1);
  });
});

describe('requests', () => {
  const app = createApp();
  const call = (method: 'get' | 'post' | 'patch', path: string, cookie = '', body?: object) =>
    request(app)[method](`/api/v1/admin/products${path}`).set('Cookie', cookie).send(body);
  beforeEach(resetFakeDb);

  it('need a staff login and valid input', async () => {
    expect((await call('get', '')).status).toBe(401);
    const cookie = await staffCookie('STORE_MANAGER');
    for (const q of ['?stock=lots', '?status=x', '?page=0', '?limit=101', '?category=A%20B']) {
      expect((await call('get', q, cookie)).status).toBe(400);
    }
    expect((await call('patch', '/1/status', cookie, { status: 'GONE' })).status).toBe(400);
    for (const body of [
      { ids: [], action: 'delete' },
      { ids: [1], action: 'burn' },
      { ids: Array.from({ length: 101 }, (_, i) => i + 1), action: 'delete' },
    ]) {
      expect((await call('post', '/bulk', cookie, body)).status).toBe(400);
    }
  });
});
