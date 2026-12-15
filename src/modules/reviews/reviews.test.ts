import request from 'supertest';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { createApp } from '../../app.js';
import { fakeDb, resetFakeDb } from '../../test/fake-auth-db.js';
import { addFakeProduct } from '../../test/fake-products.js';

vi.mock('../../lib/logger.js', () => import('../../test/logger-mock.js'));
vi.mock('../../lib/prisma.js', async () => ({
  prisma: (await import('../../test/fake-auth-db.js')).fakeDb,
}));

const app = createApp({ trustProxy: 1 });
let n = 0;
let ip = '';
type Agent = ReturnType<typeof request.agent>;
const post = (a: Agent, slug: string, body: object) =>
  a.post(`/api/v1/products/${slug}/reviews`).set('X-Forwarded-For', ip).send(body);

async function signedIn(email = 'rahima@example.com', name = 'Rahima Akter'): Promise<Agent> {
  const a = request.agent(app);
  const res = await a
    .post('/api/v1/auth/register')
    .set('X-Forwarded-For', ip)
    .send({ name, email, password: 'armart-demo-123' });
  expect(res.status).toBe(201);
  return a;
}

beforeEach(() => {
  resetFakeDb();
  ip = `10.3.0.${String(++n)}`;
  addFakeProduct(1, { slug: 'chili-powder' });
  addFakeProduct(2, { slug: 'draft-spice', published: false });
});

describe('write a review', () => {
  it('guests get 401', async () => {
    expect((await post(request.agent(app), 'chili-powder', { rating: 5 })).status).toBe(401);
  });

  it('saved as PENDING with the profile name; text trimmed; product rating unchanged', async () => {
    const a = await signedIn();
    const res = await post(a, 'chili-powder', { rating: 5, body: '  Fresh and very hot.  ' });
    expect(res.status).toBe(201);
    expect(res.body.data).toMatchObject({
      rating: 5,
      body: 'Fresh and very hot.',
      authorName: 'Rahima Akter',
      status: 'PENDING',
    });
    const row = fakeDb.review.rows()[0];
    expect(row).toMatchObject({ productId: 1, status: 'PENDING' });
    expect(fakeDb.product.rows()[0]).toMatchObject({ ratingAverage: 4.5, reviewCount: 2 });
  });

  it('rating only is fine (empty text → null); bad rating or long text → 400', async () => {
    const a = await signedIn();
    for (const bad of [
      {},
      { rating: 0 },
      { rating: 6 },
      { rating: 4.5 },
      { rating: 5, body: 'x'.repeat(2001) },
    ]) {
      expect((await post(a, 'chili-powder', bad)).status).toBe(400);
    }
    const ok = await post(a, 'chili-powder', { rating: 4, body: '   ' });
    expect(ok.status).toBe(201);
    expect(ok.body.data.body).toBeNull();
  });

  it('one per customer per product (409); others can still review it', async () => {
    const a = await signedIn();
    expect((await post(a, 'chili-powder', { rating: 5 })).status).toBe(201);
    const again = await post(a, 'chili-powder', { rating: 1 });
    expect(again.status).toBe(409);
    expect(again.body.error.message).toBe('You have already reviewed this product');
    const b = await signedIn('other@example.com', 'Karim');
    expect((await post(b, 'chili-powder', { rating: 4 })).body.data.authorName).toBe('Karim');
  });

  it('unknown or unpublished product → 404', async () => {
    const a = await signedIn();
    expect((await post(a, 'draft-spice', { rating: 5 })).status).toBe(404);
    expect((await post(a, 'nope', { rating: 5 })).status).toBe(404);
  });

  it('10 reviews per customer per hour', async () => {
    const a = await signedIn();
    for (let i = 0; i < 10; i++) await post(a, 'nope', { rating: 5 });
    expect((await post(a, 'chili-powder', { rating: 5 })).status).toBe(429);
  });
});
