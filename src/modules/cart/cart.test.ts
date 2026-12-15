import request from 'supertest';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { createApp } from '../../app.js';
import { resetFakeDb } from '../../test/fake-auth-db.js';
import { addVariant, cartState, resetFakeCart } from '../../test/fake-cart-repo.js';
import { addFakeProduct } from '../../test/fake-products.js';

vi.mock('../../lib/logger.js', () => import('../../test/logger-mock.js'));
vi.mock('../../lib/prisma.js', async () => ({
  prisma: (await import('../../test/fake-auth-db.js')).fakeDb,
}));
vi.mock('./cart.repository.js', async () => ({
  cartRepository: (await import('../../test/fake-cart-repo.js')).fakeCartRepo,
}));

const app = createApp({ trustProxy: 1 });
let n = 0;
let ip = '';
type Agent = ReturnType<typeof request.agent>;
const call = (a: Agent, method: 'get' | 'post' | 'patch' | 'delete', path: string, body?: object) =>
  a[method](`/api/v1${path}`).set('X-Forwarded-For', ip).send(body);
const add = (a: Agent, variantId: number, quantity = 1) =>
  call(a, 'post', '/cart/items', { variantId, quantity });

beforeEach(() => {
  resetFakeDb();
  resetFakeCart();
  ip = `10.4.0.${String(++n)}`;
  addVariant(1, { price: 18000 }); // chili ৳180
  addVariant(2, { price: 14000, compareAt: null }); // coriander ৳140
  addVariant(3, { price: 32000 }); // garam masala ৳320
});

describe('guest cart', () => {
  it('empty cart without a cookie; no cart row is made by reading', async () => {
    const res = await call(request.agent(app), 'get', '/cart');
    expect(res.status).toBe(200);
    expect(res.headers['cache-control']).toBe('private, no-store');
    expect(res.headers['set-cookie']).toBeUndefined();
    expect(res.body.data).toMatchObject({
      items: [],
      itemCount: 0,
      coupon: null,
      summary: { subtotal: 0, canCheckout: false },
    });
    expect(cartState.carts).toHaveLength(0);
  });

  it('PDF 04: adding builds the cart, sets the am_cart cookie, totals and free-delivery bar', async () => {
    const a = request.agent(app);
    const first = await add(a, 1, 2);
    expect(first.status).toBe(200);
    const cookie = String(first.headers['set-cookie']);
    expect(cookie).toMatch(
      /am_cart=[\w-]{43}; Max-Age=2592000; Path=\/api\/v1; Expires=.*; HttpOnly; SameSite=Lax/,
    );
    await add(a, 2);
    const res = await add(a, 3);
    expect(cartState.carts).toHaveLength(1);
    expect(cartState.carts[0]?.tokenHash).toMatch(/^[0-9a-f]{64}$/);
    expect(res.body.data.itemCount).toBe(3);
    expect(res.body.data.items[0]).toMatchObject({
      quantity: 2,
      maxQuantity: 50,
      unitPrice: 180,
      compareAtPrice: 210,
      lineTotal: 360,
      onFlashSale: false,
      isPreorder: false,
      stockStatus: 'IN_STOCK',
      stockLeft: null,
      issue: null,
      variant: { id: 1, sku: 'AM-1', labelEn: '250g' },
      product: { slug: 'product-1', imageUrl: null },
    });
    expect(res.body.data.summary).toEqual({
      subtotal: 820,
      discount: 0,
      deliveryCharge: null,
      total: 820,
      freeDelivery: { threshold: 1000, remaining: 180, progressPercent: 82, reached: false },
      minimumOrder: { amount: 200, met: true, remaining: 0 },
      canCheckout: true,
    });
  });

  it('adding the same variant again adds to its line', async () => {
    const a = request.agent(app);
    await add(a, 1);
    const res = await add(a, 1, 3);
    expect(res.body.data.items).toHaveLength(1);
    expect(res.body.data.items[0].quantity).toBe(4);
  });

  it('change quantity, remove a line (twice is fine), clear all', async () => {
    const a = request.agent(app);
    await add(a, 1);
    const cart = (await add(a, 2)).body.data;
    const [l1, l2] = cart.items as { id: number }[];
    if (!l1 || !l2) throw new Error('fixture');
    expect(
      (await call(a, 'patch', `/cart/items/${String(l1.id)}`, { quantity: 5 })).body.data.items[0]
        .quantity,
    ).toBe(5);
    expect((await call(a, 'patch', `/cart/items/${String(l1.id)}`, { quantity: 0 })).status).toBe(
      400,
    );
    expect((await call(a, 'patch', '/cart/items/999', { quantity: 1 })).status).toBe(404);
    expect((await call(a, 'delete', `/cart/items/${String(l2.id)}`)).body.data.itemCount).toBe(1);
    expect((await call(a, 'delete', `/cart/items/${String(l2.id)}`)).status).toBe(200);
    expect((await call(a, 'delete', '/cart')).body.data).toMatchObject({ items: [], itemCount: 0 });
  });

  it("another visitor's line ids are not theirs (404)", async () => {
    const a = request.agent(app);
    const id = (await add(a, 1)).body.data.items[0].id as number;
    const b = request.agent(app);
    await add(b, 2);
    expect((await call(b, 'patch', `/cart/items/${String(id)}`, { quantity: 2 })).status).toBe(404);
    await call(b, 'delete', `/cart/items/${String(id)}`);
    expect((await call(a, 'get', '/cart')).body.data.itemCount).toBe(1);
  });

  it('a forged or old cookie is just an empty cart', async () => {
    const res = await request(app)
      .get('/api/v1/cart')
      .set('Cookie', 'am_cart=nope')
      .set('X-Forwarded-For', ip);
    expect(res.body.data.itemCount).toBe(0);
  });
});

describe('stock and availability', () => {
  it('more than the stock → 409 OUT_OF_STOCK with how many more fit', async () => {
    addVariant(4, { stock: 5 });
    const a = request.agent(app);
    await add(a, 4, 3);
    const res = await add(a, 4, 3);
    expect(res.status).toBe(409);
    expect(res.body.error).toEqual({
      code: 'OUT_OF_STOCK',
      message: 'Only 2 more available',
      details: { available: 2, maxQuantity: 5 },
    });
    const id = (await call(a, 'get', '/cart')).body.data.items[0].id as number;
    expect((await call(a, 'patch', `/cart/items/${String(id)}`, { quantity: 6 })).status).toBe(409);
    addVariant(5, { stock: 0 });
    expect((await add(a, 5)).body.error.message).toBe('This item is out of stock');
  });

  it('low stock shows "only N left"; pre-order products go beyond stock', async () => {
    addVariant(4, { stock: 5 });
    addVariant(6, { stock: 1, preorder: true });
    const a = request.agent(app);
    await add(a, 4);
    const res = await add(a, 6, 3);
    expect(res.status).toBe(200);
    expect(res.body.data.items[0]).toMatchObject({ stockStatus: 'LOW_STOCK', stockLeft: 5 });
    expect(res.body.data.items[1]).toMatchObject({
      quantity: 3,
      isPreorder: true,
      maxQuantity: 99,
    });
  });

  it('stock falling after adding: quantity lowered once (QUANTITY_REDUCED); sold out or unpublished block checkout', async () => {
    const a = request.agent(app);
    await add(a, 1, 4);
    await add(a, 2);
    await add(a, 3);
    const v1 = cartState.variants.get(1);
    const v2 = cartState.variants.get(2);
    const v3 = cartState.variants.get(3);
    if (!v1 || !v2 || !v3) throw new Error('fixture');
    v1.stock = 2;
    v2.stock = 0;
    v3.product.status = 'DRAFT';
    const res = (await call(a, 'get', '/cart')).body.data;
    expect(
      res.items.map((l: { quantity: number; issue: string | null; maxQuantity: number }) => [
        l.quantity,
        l.issue,
        l.maxQuantity,
      ]),
    ).toEqual([
      [2, 'QUANTITY_REDUCED', 2],
      [1, 'OUT_OF_STOCK', 0],
      [1, 'UNAVAILABLE', 0],
    ]);
    expect(res.summary).toMatchObject({ subtotal: 360, canCheckout: false });
    const again = (await call(a, 'get', '/cart')).body.data;
    expect(again.items[0]).toMatchObject({ quantity: 2, issue: null });
  });

  it('unknown or unpublished variant → 404', async () => {
    addVariant(7, { published: false });
    expect((await add(request.agent(app), 7)).status).toBe(404);
    expect((await add(request.agent(app), 999)).status).toBe(404);
    expect(
      (await call(request.agent(app), 'post', '/cart/items', { variantId: 1, quantity: 100 }))
        .status,
    ).toBe(400);
  });

  it('50 different items at most', async () => {
    const a = request.agent(app);
    for (let i = 100; i < 150; i++) {
      addVariant(i);
      expect((await add(a, i)).status).toBe(200);
    }
    addVariant(150);
    const res = await add(a, 150);
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('CART_FULL');
  });

  it('flash sale price in the cart, capped by the sale quantity left', async () => {
    addVariant(8, { price: 18000, sale: { salePrice: 15000, quantityLimit: 10, soldCount: 7 } });
    const a = request.agent(app);
    const res = await add(a, 8, 2);
    expect(res.body.data.items[0]).toMatchObject({
      unitPrice: 150,
      compareAtPrice: 180,
      onFlashSale: true,
      maxQuantity: 3,
      lineTotal: 300,
    });
    expect((await add(a, 8, 2)).body.error.details).toEqual({ available: 1, maxQuantity: 3 });
  });

  it('minimum order: below ৳200 cannot check out', async () => {
    addVariant(9, { price: 15000 });
    const res = await add(request.agent(app), 9);
    expect(res.body.data.summary).toMatchObject({
      minimumOrder: { amount: 200, met: false, remaining: 50 },
      canCheckout: false,
    });
  });
});

describe('customers', () => {
  const register = async (a: Agent, email = 'rahima@example.com') => {
    const res = await call(a, 'post', '/auth/register', {
      name: 'Rahima Akter',
      email,
      password: 'armart-demo-123',
    });
    expect(res.status).toBe(201);
    return res;
  };

  it("on sign-in the guest cart is added into the customer's cart and the cookie removed", async () => {
    const other = request.agent(app);
    await register(other, 'rahima@example.com');
    await add(other, 1, 2);
    await add(other, 3);
    await call(other, 'post', '/auth/logout');

    const a = request.agent(app);
    await add(a, 1, 3);
    await add(a, 2);
    expect(cartState.carts).toHaveLength(2);
    const login = await call(a, 'post', '/auth/login', {
      email: 'rahima@example.com',
      password: 'armart-demo-123',
    });
    expect(login.status).toBe(200);
    expect(String(login.headers['set-cookie'])).toMatch(
      /am_cart=; Path=\/api\/v1; Expires=Thu, 01 Jan 1970/,
    );

    const cart = (await call(a, 'get', '/cart')).body.data;
    expect(
      cart.items.map((l: { variant: { id: number }; quantity: number }) => [
        l.variant.id,
        l.quantity,
      ]),
    ).toEqual([
      [1, 5],
      [3, 1],
      [2, 1],
    ]);
    expect(cartState.carts).toHaveLength(1);
    expect(cartState.carts[0]?.customerId).not.toBeNull();
  });

  it('a new account gets the guest cart; after logout the browser has an empty guest cart', async () => {
    const a = request.agent(app);
    await add(a, 1);
    await register(a);
    expect((await call(a, 'get', '/cart')).body.data.itemCount).toBe(1);
    await call(a, 'post', '/auth/logout');
    expect((await call(a, 'get', '/cart')).body.data.itemCount).toBe(0);
  });

  it('an expired login → 401 (refresh, then the customer cart), never the guest cart', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    try {
      const a = request.agent(app);
      await register(a);
      await add(a, 1);
      vi.setSystemTime(new Date(Date.now() + 16 * 60_000));
      expect((await call(a, 'get', '/cart')).status).toBe(401);
      expect((await call(a, 'post', '/auth/refresh')).status).toBe(200);
      expect((await call(a, 'get', '/cart')).body.data.itemCount).toBe(1);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('suggestions', () => {
  it('same categories first, not already in the cart, then best sellers', async () => {
    for (const id of [1, 2, 3, 4]) addFakeProduct(id);
    cartState.products = [
      { id: 1, categoryId: 10, soldCount: 99 },
      { id: 2, categoryId: 20, soldCount: 500 },
      { id: 3, categoryId: 10, soldCount: 5 },
      { id: 4, categoryId: 30, soldCount: 50 },
    ];
    const a = request.agent(app);
    await add(a, 1);
    const res = await call(a, 'get', '/cart/suggestions');
    expect(res.body.data.map((p: { id: number }) => p.id)).toEqual([3, 2, 4]);
  });
});
