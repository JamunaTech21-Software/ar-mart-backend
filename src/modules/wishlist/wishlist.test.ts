import request from 'supertest';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { createApp } from '../../app.js';
import { fakeDb, resetFakeDb } from '../../test/fake-auth-db.js';
import { addFakeProduct } from '../../test/fake-products.js';
import { MAX_WISHLIST } from './wishlist.service.js';

vi.mock('../../lib/logger.js', () => import('../../test/logger-mock.js'));
vi.mock('../../lib/prisma.js', async () => ({
  prisma: (await import('../../test/fake-auth-db.js')).fakeDb,
}));

const app = createApp({ trustProxy: 1 });
let n = 0;
let ip = '';
type Agent = ReturnType<typeof request.agent>;
const call = (a: Agent, method: 'get' | 'put' | 'delete', path: string) =>
  a[method](`/api/v1${path}`).set('X-Forwarded-For', ip);

async function signedIn(email = 'rahima@example.com'): Promise<Agent> {
  const a = request.agent(app);
  const res = await a
    .post('/api/v1/auth/register')
    .set('X-Forwarded-For', ip)
    .send({ name: 'Rahima Akter', email, password: 'armart-demo-123' });
  expect(res.status).toBe(201);
  return a;
}
const tick = () => vi.setSystemTime(new Date(Date.now() + 1000));

beforeEach(() => {
  resetFakeDb();
  ip = `10.2.0.${String(++n)}`;
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-12-14T08:00:00Z'));
  for (const id of [1, 2, 3]) addFakeProduct(id);
  addFakeProduct(4, { published: false });
});
afterEach(() => {
  vi.useRealTimers();
});

describe('wishlist', () => {
  it('guests get 401; answers are never cached', async () => {
    expect((await call(request.agent(app), 'get', '/me/wishlist')).status).toBe(401);
    expect((await call(request.agent(app), 'put', '/me/wishlist/1')).status).toBe(401);
    const a = await signedIn();
    const res = await call(a, 'get', '/me/wishlist/ids');
    expect(res.headers['cache-control']).toBe('private, no-store');
    expect(res.body.data).toEqual({ productIds: [], count: 0 });
  });

  it('add is safe to repeat, returns the badge count; ids newest first; cards in the same order', async () => {
    const a = await signedIn();
    const first = await call(a, 'put', '/me/wishlist/1');
    expect(first.body.data).toEqual({ productId: 1, inWishlist: true, count: 1 });
    tick();
    expect((await call(a, 'put', '/me/wishlist/3')).body.data.count).toBe(2);
    expect((await call(a, 'put', '/me/wishlist/3')).body.data.count).toBe(2);
    expect((await call(a, 'get', '/me/wishlist/ids')).body.data).toEqual({
      productIds: [3, 1],
      count: 2,
    });

    const list = await call(a, 'get', '/me/wishlist?limit=1&page=2');
    expect(list.body.meta).toEqual({ page: 2, limit: 1, total: 2, totalPages: 2 });
    expect(list.body.data).toHaveLength(1);
    expect(list.body.data[0]).toMatchObject({
      id: 1,
      slug: 'product-1',
      variant: { id: 10, price: 180, compareAtPrice: 210 },
      discountPercent: 14,
      stockStatus: 'IN_STOCK',
    });
  });

  it('remove is safe to repeat', async () => {
    const a = await signedIn();
    await call(a, 'put', '/me/wishlist/2');
    expect((await call(a, 'delete', '/me/wishlist/2')).body.data).toEqual({
      productId: 2,
      inWishlist: false,
      count: 0,
    });
    const again = await call(a, 'delete', '/me/wishlist/2');
    expect(again.status).toBe(200);
    expect(again.body.data.count).toBe(0);
  });

  it('unknown or unpublished product → 404; a product unpublished later is hidden, and back when republished', async () => {
    const a = await signedIn();
    expect((await call(a, 'put', '/me/wishlist/4')).status).toBe(404);
    expect((await call(a, 'put', '/me/wishlist/999')).status).toBe(404);
    expect((await call(a, 'put', '/me/wishlist/abc')).status).toBe(400);

    await call(a, 'put', '/me/wishlist/2');
    const p2 = fakeDb.product.rows().find((r) => r.id === 2);
    if (!p2) throw new Error('fixture');
    p2.status = 'ARCHIVED';
    expect((await call(a, 'get', '/me/wishlist/ids')).body.data).toEqual({
      productIds: [],
      count: 0,
    });
    expect((await call(a, 'get', '/me/wishlist')).body.meta.total).toBe(0);
    p2.status = 'PUBLISHED';
    expect((await call(a, 'get', '/me/wishlist/ids')).body.data.productIds).toEqual([2]);
  });

  it('each customer sees only their own; at most MAX_WISHLIST', async () => {
    const a = await signedIn();
    await call(a, 'put', '/me/wishlist/1');
    const b = await signedIn('other@example.com');
    expect((await call(b, 'get', '/me/wishlist/ids')).body.data.count).toBe(0);

    const customerId = fakeDb.customer.rows().find((c) => c.email === 'other@example.com')?.id;
    for (let i = 0; i < MAX_WISHLIST; i++) {
      await fakeDb.wishlistItem.create({ data: { customerId, productId: 1000 + i } });
    }
    const full = await call(b, 'put', '/me/wishlist/1');
    expect(full.status).toBe(409);
  });
});
