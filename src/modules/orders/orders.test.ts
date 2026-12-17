import request from 'supertest';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { createApp } from '../../app.js';
import { config, parseConfig } from '../../config/env.js';
import { fakeDb, resetFakeDb } from '../../test/fake-auth-db.js';
import { addVariant, cartState, resetFakeCart } from '../../test/fake-cart-repo.js';
import { checkoutState, resetFakeCheckout } from '../../test/fake-checkout-repo.js';
import { ACCESS_COOKIE, signAccessToken } from '../auth/session.service.js';
import type * as CheckoutRepository from '../checkout/checkout.repository.js';
import type { OrderRow } from '../checkout/checkout.repository.js';
import { clearLocationCache } from '../locations/locations.service.js';

vi.hoisted(() => {
  process.env.DEV_ORDER_STATUS = 'true';
});
vi.mock('../../lib/logger.js', () => import('../../test/logger-mock.js'));
vi.mock('../../lib/prisma.js', async () => ({
  prisma: (await import('../../test/fake-auth-db.js')).fakeDb,
}));
vi.mock('../cart/cart.repository.js', async () => ({
  cartRepository: (await import('../../test/fake-cart-repo.js')).fakeCartRepo,
}));
vi.mock('../checkout/checkout.repository.js', async (orig) => ({
  ...(await orig<typeof CheckoutRepository>()),
  checkoutRepository: (await import('../../test/fake-checkout-repo.js')).fakeCheckoutRepo,
}));
vi.mock('./orders.repository.js', async () => {
  await import('../checkout/checkout.repository.js');
  return { ordersRepository: (await import('../../test/fake-checkout-repo.js')).fakeOrdersRepo };
});
vi.mock('../checkout/zones.service.js', () => ({
  zoneForThana: () =>
    Promise.resolve({
      id: 1,
      nameBn: 'ঢাকার ভিতরে',
      nameEn: 'Inside Dhaka',
      charge: 6000,
      etaBn: '২৪ ঘণ্টা',
      etaEn: '24 hours',
      etaDays: 1,
    }),
}));

const app = createApp({ trustProxy: 1 });
let n = 0;
let phone = '';

/** A guest's COD order: 2 × ৳180 + ৳60 = ৳420. */
async function placeOrder() {
  const a = request.agent(app);
  const ip = `10.7.0.${String(++n)}`;
  phone = `0181${String(1_000_000 + n)}`;
  await a.post('/api/v1/cart/items').set('X-Forwarded-For', ip).send({ variantId: 1, quantity: 2 });
  const res = await a
    .post('/api/v1/checkout')
    .set('X-Forwarded-For', ip)
    .send({
      checkoutId: `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`,
      name: 'Nusrat Jahan',
      phone,
      address: { divisionId: 6, districtId: 47, thanaId: 1003, addressLine: 'House 7, Road 3' },
      paymentMethod: 'COD',
      acceptTerms: true,
      note: 'Call first',
      expectedTotal: 420,
    });
  expect(res.status).toBe(201);
  return res.body.data as { order: { orderNo: string }; confirmationToken: string };
}
const confirmation = (orderNo: string, headers: Record<string, string> = {}) =>
  request(app).get(`/api/v1/orders/${orderNo}/confirmation`).set(headers);
const track = (orderNo: string, p: string) =>
  request(app).post('/api/v1/orders/track').send({ orderNo, phone: p });
const move = (orderNo: string, body: object) =>
  request(app).post(`/api/v1/dev/orders/${orderNo}/status`).send(body);

beforeAll(() => {
  fakeDb.division.insert([{ id: 6, nameBn: 'ঢাকা', nameEn: 'Dhaka' }]);
  fakeDb.district.insert([{ id: 47, divisionId: 6, nameBn: 'ঢাকা', nameEn: 'Dhaka' }]);
  fakeDb.thana.insert([
    { id: 1003, districtId: 47, nameBn: 'ধানমন্ডি', nameEn: 'Dhanmondi', isCityArea: true },
  ]);
  fakeDb.storeSetting.insert([{ id: 1, freeDeliveryOver: 100_000, minimumOrder: 5_000 }]);
  fakeDb.paymentMethodSetting.insert([{ id: 1, method: 'COD', isEnabled: true, sortOrder: 1 }]);
  clearLocationCache();
});
beforeEach(() => {
  resetFakeDb();
  resetFakeCart();
  resetFakeCheckout();
  addVariant(1, { price: 18000 });
});

describe('GET /orders/:orderNo/confirmation', () => {
  it('opens with the token from checkout, never cached', async () => {
    const { order, confirmationToken } = await placeOrder();
    const res = await confirmation(order.orderNo, { 'X-Order-Token': confirmationToken });
    expect(res.status).toBe(200);
    expect(res.headers['cache-control']).toBe('private, no-store');
    expect(res.body.data.order).toMatchObject({ orderNo: order.orderNo, total: 420, phone });
    expect(res.body.data.progress).toMatchObject({ courier: null });
    expect(res.body.data.progress.expectedDeliveryOn).toMatch(/^\d{4}-\d\d-\d\d$/);
    expect(res.body.data.progress.timeline[1]).toEqual({
      step: 'CONFIRMED',
      state: 'CURRENT',
      at: null,
    });
    expect(JSON.stringify(res.body)).not.toContain('onfirmationToken');
  });

  it('404 for everyone else, the same as for a number that does not exist', async () => {
    const first = await placeOrder();
    const second = await placeOrder();
    const answers = await Promise.all([
      confirmation(first.order.orderNo),
      confirmation(first.order.orderNo, { 'X-Order-Token': second.confirmationToken }),
      confirmation(first.order.orderNo, { 'X-Order-Token': '' }),
      confirmation('AR-99999', { 'X-Order-Token': first.confirmationToken }),
    ]);
    for (const res of answers) {
      expect([res.status, res.body.error.message]).toEqual([404, 'Order not found']);
    }
    expect((await confirmation('nonsense')).status).toBe(400);
  });

  it('the signed-in owner needs no token; another customer gets 404', async () => {
    const { order } = await placeOrder();
    const row = checkoutState.orders[0]?.row;
    if (!row) throw new Error('no order');
    row.customerId = 7;
    const as = async (id: number) => ({
      Cookie: `${ACCESS_COOKIE}=${await signAccessToken(id)}`,
    });
    expect((await confirmation(order.orderNo, await as(7))).status).toBe(200);
    expect((await confirmation(order.orderNo, await as(8))).status).toBe(404);
    expect((await confirmation(order.orderNo, { Cookie: `${ACCESS_COOKIE}=old` })).status).toBe(
      401,
    );
  });
});

describe('GET /orders/:orderNo/invoice', () => {
  const invoice = (orderNo: string, headers: Record<string, string> = {}) =>
    request(app).get(`/api/v1/orders/${orderNo}/invoice`).set(headers);

  it('a locked-down HTML page for whoever may open the confirmation', async () => {
    const { order, confirmationToken } = await placeOrder();
    const res = await invoice(order.orderNo, { 'X-Order-Token': confirmationToken });
    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toBe('text/html; charset=utf-8');
    expect(res.headers['cache-control']).toBe('private, no-store');
    expect(res.headers['content-security-policy']).toContain("default-src 'none'");
    expect(res.text).toContain(`Invoice ${order.orderNo}`);
    expect(res.text).not.toContain('<script');

    const no = await invoice(order.orderNo);
    expect([no.status, no.body.error.code]).toEqual([404, 'NOT_FOUND']);
    const owner = { Cookie: `${ACCESS_COOKIE}=${await signAccessToken(55)}` };
    expect((await invoice(order.orderNo, owner)).status).toBe(404);
    const row = checkoutState.orders[0]?.row;
    if (row) row.customerId = 55;
    expect((await invoice(order.orderNo, owner)).status).toBe(200);
  });

  it('not before a card order is paid', async () => {
    const { order, confirmationToken } = await placeOrder();
    const row = checkoutState.orders[0]?.row;
    if (row) row.status = 'AWAITING_PAYMENT';
    expect((await invoice(order.orderNo, { 'X-Order-Token': confirmationToken })).status).toBe(409);
  });
});

describe('POST /orders/track', () => {
  it('order number and phone in the usual spellings; no personal data', async () => {
    const { order } = await placeOrder();
    const res = await track(`#${order.orderNo.toLowerCase()}`, `+88${phone}`);
    expect(res.status).toBe(200);
    expect(res.headers['cache-control']).toBe('private, no-store');
    expect(res.body.data.order).toMatchObject({ status: 'PENDING', total: 420 });
    const text = JSON.stringify(res.body);
    for (const secret of [phone, 'Nusrat', 'Road 3', 'Call first', 'Dhanmondi']) {
      expect(text).not.toContain(secret);
    }
  });

  it('wrong phone and unknown order look the same; bad input → 400', async () => {
    const { order } = await placeOrder();
    const wrong = await track(order.orderNo, '01999999999');
    const unknown = await track('AR-77777', phone);
    expect([wrong.status, unknown.status]).toEqual([404, 404]);
    expect(wrong.body.error).toEqual(unknown.body.error);
    const bad = await track('hello', '123');
    expect(bad.status).toBe(400);
    expect(bad.body.error.details.map((d: { path: string }) => d.path)).toEqual([
      'orderNo',
      'phone',
    ]);
  });

  it('stops guessing the phone of one order; normal look-ups are never limited', async () => {
    const { order } = await placeOrder();
    for (let i = 0; i < 15; i++) expect((await track(order.orderNo, phone)).status).toBe(200);
    for (let i = 0; i < 10; i++) {
      expect((await track(order.orderNo, `0170000${String(1000 + i)}`)).status).toBe(404);
    }
    expect((await track(order.orderNo, '01700009999')).status).toBe(429);
  });

  it('stops trying one phone on many order numbers', async () => {
    for (let i = 0; i < 10; i++) {
      expect((await track(`AR-${String(20000 + i)}`, '01711111111')).status).toBe(404);
    }
    expect((await track('AR-20050', '01711111111')).status).toBe(429);
  });
});

describe('my orders', () => {
  let next = 100;
  let me = 0;
  let cookie = '';
  const get = (path: string) => request(app).get(`/api/v1/me/orders${path}`).set('Cookie', cookie);
  const again = (orderNo: string) =>
    request(app).post(`/api/v1/me/orders/${orderNo}/reorder`).set('Cookie', cookie);
  /** Places an order as a guest, then gives it to this customer. */
  async function mine(status: string, change: (row: OrderRow) => void = () => undefined) {
    const { order } = await placeOrder();
    const row = checkoutState.orders.at(-1)?.row;
    if (!row) throw new Error('no order');
    row.customerId = me;
    row.status = status as OrderRow['status'];
    change(row);
    return order.orderNo;
  }
  beforeEach(async () => {
    me = ++next;
    cookie = `${ACCESS_COOKIE}=${await signAccessToken(me)}`;
  });

  it('newest first, tabs, pages; only this customer', async () => {
    const pending = await mine('PENDING');
    const delivered = await mine('DELIVERED');
    const returned = await mine('RETURNED');
    const cancelled = await mine('CANCELLED');
    await placeOrder(); // somebody else's
    const numbers = async (q: string) =>
      (await get(q)).body.data.map((o: { orderNo: string }) => o.orderNo) as string[];
    expect(await numbers('')).toEqual([cancelled, returned, delivered, pending]);
    expect(await numbers('?filter=ongoing')).toEqual([pending]);
    expect(await numbers('?filter=completed')).toEqual([delivered]);
    expect(await numbers('?filter=cancelled')).toEqual([cancelled, returned]);
    const page = await get('?page=2&limit=3');
    expect(page.body.meta).toEqual({ page: 2, limit: 3, total: 4, totalPages: 2 });
    expect(page.body.data).toEqual([
      {
        orderNo: pending,
        status: 'PENDING',
        paymentStatus: 'UNPAID',
        paymentMethod: 'COD',
        createdAt: expect.any(String),
        total: 420,
        itemCount: 1,
      },
    ]);
    expect((await get('?filter=other')).status).toBe(400);
  });

  it('stats: coupon and struck-through savings, without cancelled, returned or unpaid', async () => {
    expect((await get('/stats')).body.data).toEqual({
      totalOrders: 0,
      ongoingOrders: 0,
      totalSaved: 0,
    });
    // ৳210 struck through, ৳180 paid, 2 pieces = ৳60 saved per order
    await mine('PENDING', (r) => (r.discount = 4200));
    await mine('DELIVERED');
    await mine('AWAITING_PAYMENT');
    await mine('CANCELLED');
    await mine('RETURNED');
    expect((await get('/stats')).body.data).toEqual({
      totalOrders: 5,
      ongoingOrders: 2,
      totalSaved: 162,
    });
  });

  it('detail: own orders only; signed out → 401', async () => {
    const orderNo = await mine('PENDING');
    const res = await get(`/${orderNo}`);
    expect(res.status).toBe(200);
    expect(res.headers['cache-control']).toBe('private, no-store');
    expect(res.body.data).toMatchObject({ order: { orderNo }, progress: { courier: null } });
    const other = (await placeOrder()).order.orderNo;
    expect((await get(`/${other}`)).status).toBe(404);
    expect((await again(other)).status).toBe(404);
    for (const path of ['', '/stats', `/${orderNo}`]) {
      expect((await request(app).get(`/api/v1/me/orders${path}`)).status).toBe(401);
    }
    expect((await request(app).post(`/api/v1/me/orders/${orderNo}/reorder`)).status).toBe(401);
  });

  it("order again: today's price, safe to repeat, keeps what is in the cart", async () => {
    const orderNo = await mine('DELIVERED');
    addVariant(1, { price: 20000 });
    const first = await again(orderNo);
    expect(first.body.data).toMatchObject({
      addedCount: 1,
      problems: [],
      cart: { items: [{ quantity: 2, unitPrice: 200 }] },
    });
    expect((await again(orderNo)).body.data.cart.items[0].quantity).toBe(2);
    const item = cartState.items[0];
    if (item) item.quantity = 5;
    expect((await again(orderNo)).body.data.cart.items[0].quantity).toBe(5);
  });

  it('order again: says what is missing', async () => {
    const orderNo = await mine('DELIVERED', (r) => {
      const [line] = r.items;
      if (!line) throw new Error('no line');
      const other = (variantId: number | null, nameEn: string) => ({
        ...line,
        variantId,
        productNameEn: nameEn,
      });
      r.items = [line, other(2, 'Sold out'), other(3, 'Hidden'), other(null, 'Deleted')];
    });
    addVariant(1, { stock: 1 });
    addVariant(2, { stock: 0 });
    addVariant(3, { published: false });
    const { data } = (await again(orderNo)).body;
    expect(data.addedCount).toBe(1);
    expect(
      data.problems.map((p: { nameEn: string; reason: string; quantity: number }) => [
        p.nameEn,
        p.reason,
        p.quantity,
      ]),
    ).toEqual([
      ['Product 1', 'QUANTITY_REDUCED', 1],
      ['Sold out', 'OUT_OF_STOCK', 0],
      ['Hidden', 'UNAVAILABLE', 0],
      ['Deleted', 'UNAVAILABLE', 0],
    ]);
    expect(data.cart.items).toHaveLength(1);
  });

  it('order again: a full cart takes no new products', async () => {
    const orderNo = await mine('DELIVERED');
    cartState.carts.push({
      id: 900,
      customerId: me,
      tokenHash: null,
      couponId: null,
      updatedAt: new Date(),
    });
    for (let v = 1000; v < 1050; v++) {
      addVariant(v);
      cartState.items.push({ id: v, cartId: 900, variantId: v, quantity: 1, seq: v });
    }
    const { data } = (await again(orderNo)).body;
    expect([data.addedCount, data.problems[0].reason]).toEqual([0, 'CART_FULL']);
  });
});

describe('test tool: POST /dev/orders/:orderNo/status', () => {
  it('moves a COD order to delivered and paid, with courier details', async () => {
    const { order } = await placeOrder();
    expect((await move(order.orderNo, { status: 'CONFIRMED' })).status).toBe(200);
    const shipped = await move(order.orderNo, {
      status: 'SHIPPED',
      courierName: 'Delivery partner',
      trackingCode: 'CN-88213',
    });
    expect(shipped.body.data.progress.courier).toEqual({
      name: 'Delivery partner',
      trackingCode: 'CN-88213',
    });
    expect((await move(order.orderNo, { status: 'CANCELLED' })).status).toBe(409);
    await move(order.orderNo, { status: 'DELIVERED' });
    const done = await track(order.orderNo, phone);
    expect(done.body.data.order).toMatchObject({ status: 'DELIVERED', paymentStatus: 'PAID' });
    expect(done.body.data.progress.expectedDeliveryOn).toBeNull();
    expect(done.body.data.progress.courier.trackingCode).toBe('CN-88213');
  });

  it('refuses steps back, unknown orders, and courier details on other steps', async () => {
    const { order } = await placeOrder();
    await move(order.orderNo, { status: 'PACKED' });
    const back = await move(order.orderNo, { status: 'CONFIRMED' });
    expect([back.status, back.body.error.message]).toEqual([
      409,
      'An order that is PACKED cannot become CONFIRMED',
    ]);
    expect((await move('AR-99999', { status: 'PACKED' })).status).toBe(404);
    expect((await move(order.orderNo, { status: 'PENDING' })).status).toBe(400);
    expect((await move(order.orderNo, { status: 'CANCELLED', trackingCode: 'CN-1' })).status).toBe(
      400,
    );
  });

  it('off by default and refused in production', () => {
    const base = {
      DATABASE_URL: 'mysql://u:p@localhost:3306/db',
      JWT_ACCESS_SECRET: 'a'.repeat(40),
      JWT_REFRESH_SECRET: 'b'.repeat(40),
      CORS_ORIGINS: 'http://localhost:3000',
      PUBLIC_URL: 'http://localhost:4100',
    };
    expect(config.devOrderStatus).toBe(true); // this file switches it on
    expect(parseConfig(base).devOrderStatus).toBe(false);
    expect(() =>
      parseConfig({
        ...base,
        NODE_ENV: 'production',
        ALLOW_MOCK_MESSAGES_IN_PRODUCTION: 'true',
        DEV_ORDER_STATUS: 'true',
      }),
    ).toThrow(/DEV_ORDER_STATUS/);
  });
});
