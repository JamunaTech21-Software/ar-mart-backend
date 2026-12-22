import request from 'supertest';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { createApp } from '../../app.js';
import { fakeDb, resetFakeDb } from '../../test/fake-auth-db.js';
import { addCoupon, addVariant, cartState, resetFakeCart } from '../../test/fake-cart-repo.js';
import { checkoutState, resetFakeCheckout } from '../../test/fake-checkout-repo.js';
import { logLines } from '../../test/logger-mock.js';
import { clearLocationCache } from '../locations/locations.service.js';
import type * as CheckoutRepository from './checkout.repository.js';

vi.mock('../../lib/logger.js', () => import('../../test/logger-mock.js'));
vi.mock('../../lib/prisma.js', async () => ({
  prisma: (await import('../../test/fake-auth-db.js')).fakeDb,
}));
vi.mock('../cart/cart.repository.js', async () => ({
  cartRepository: (await import('../../test/fake-cart-repo.js')).fakeCartRepo,
}));
vi.mock('./checkout.repository.js', async (orig) => ({
  ...(await orig<typeof CheckoutRepository>()),
  checkoutRepository: (await import('../../test/fake-checkout-repo.js')).fakeCheckoutRepo,
}));
// Card payments have their own tests (payments.test.ts): here Stripe is not set up.
vi.mock('../payments/card-gateway.js', () => ({ cardGateway: () => null }));
// Zone by thana: 1003 Dhanmondi → Inside Dhaka ৳60, 1 Savar → Dhaka suburbs ৳100.
const INSIDE = {
  id: 1,
  nameBn: 'ঢাকার ভিতরে',
  nameEn: 'Inside Dhaka',
  coversBn: 'ঢাকা সিটি',
  coversEn: 'Dhaka city corporations',
  charge: 6000,
  etaBn: '২৪ ঘণ্টা',
  etaEn: '24 hours',
  isDefault: false,
  isActive: true,
  sortOrder: 1,
};
const SUBURBS = {
  ...INSIDE,
  id: 2,
  nameEn: 'Dhaka suburbs',
  charge: 10000,
  etaEn: '1–2 days',
  sortOrder: 2,
};
vi.mock('./zones.service.js', () => ({
  zoneForThana: (_db: unknown, _loc: unknown, thanaId: number) =>
    Promise.resolve(thanaId === 1 ? SUBURBS : INSIDE),
}));

const app = createApp({ trustProxy: 1 });
let n = 0;
let ip = '';
type Agent = ReturnType<typeof request.agent>;
const call = (a: Agent, method: 'get' | 'post', path: string, body?: object) =>
  a[method](`/api/v1${path}`).set('X-Forwarded-For', ip).send(body);
let uuidN = 0;
const uuid = () => `00000000-0000-4000-8000-${String(++uuidN).padStart(12, '0')}`;
const body = (o: Record<string, unknown> = {}) => ({
  checkoutId: uuid(),
  name: 'Rahima Akter',
  phone: '01712345678',
  address: { divisionId: 6, districtId: 47, thanaId: 1003, addressLine: 'House 12, Road 5' },
  paymentMethod: 'COD',
  acceptTerms: true,
  expectedTotal: 880,
  ...o,
});
const checkout = (a: Agent, o: Record<string, unknown> = {}) =>
  call(a, 'post', '/checkout', body(o));
async function cartWith(lines: [number, number][]): Promise<Agent> {
  const a = request.agent(app);
  for (const [variantId, quantity] of lines) {
    expect((await call(a, 'post', '/cart/items', { variantId, quantity })).status).toBe(200);
  }
  return a;
}

beforeAll(() => {
  fakeDb.division.insert([{ id: 6, nameBn: 'ঢাকা', nameEn: 'Dhaka' }]);
  fakeDb.district.insert([{ id: 47, divisionId: 6, nameBn: 'ঢাকা', nameEn: 'Dhaka' }]);
  fakeDb.thana.insert([
    { id: 1003, districtId: 47, nameBn: 'ধানমন্ডি', nameEn: 'Dhanmondi', isCityArea: true },
    { id: 1, districtId: 47, nameBn: 'সাভার', nameEn: 'Savar', isCityArea: false },
  ]);
  fakeDb.deliveryZone.insert([INSIDE, SUBURBS]);
  fakeDb.storeSetting.insert([{ id: 1, freeDeliveryOver: 100_000, minimumOrder: 20_000 }]);
  fakeDb.paymentMethodSetting.insert(
    (
      [
        ['COD', true, 1],
        ['BKASH', false, 2],
        ['NAGAD', false, 3],
        ['CARD', true, 4],
      ] as const
    ).map(([method, isEnabled, sortOrder], i) => ({
      id: i + 1,
      method,
      isEnabled,
      sortOrder,
      nameBn: method,
      nameEn: method,
      descriptionBn: '',
      descriptionEn: '',
    })),
  );
  clearLocationCache();
});
beforeEach(() => {
  resetFakeDb();
  resetFakeCart();
  resetFakeCheckout();
  ip = `10.5.0.${String(++n)}`;
  addVariant(1, { price: 18000 }); // ৳180
  addVariant(2, { price: 14000, compareAt: null, categoryId: 20 }); // ৳140
  addVariant(3, { price: 32000 }); // ৳320
});

describe('options and quote', () => {
  it('zones, payment methods (only COD without Stripe keys), amounts', async () => {
    const res = await request(app).get('/api/v1/checkout/options');
    expect(
      res.body.data.zones.map((z: { nameEn: string; charge: number }) => [z.nameEn, z.charge]),
    ).toEqual([
      ['Inside Dhaka', 60],
      ['Dhaka suburbs', 100],
    ]);
    expect(
      res.body.data.paymentMethods.map((m: { method: string; available: boolean }) => [
        m.method,
        m.available,
      ]),
    ).toEqual([
      ['COD', true],
      ['BKASH', false],
      ['NAGAD', false],
      ['CARD', false],
    ]);
    expect(res.body.data).toMatchObject({ freeDeliveryOver: 1000, minimumOrder: 200 });
  });

  it('quote: the zone for the thana and the delivery charge in the cart totals', async () => {
    const a = await cartWith([
      [1, 2],
      [2, 1],
      [3, 1],
    ]);
    const res = await call(a, 'get', '/checkout/quote?thanaId=1');
    expect(res.body.data.zone).toMatchObject({ nameEn: 'Dhaka suburbs', charge: 100 });
    expect(res.body.data.cart.summary).toMatchObject({
      subtotal: 820,
      deliveryCharge: 100,
      total: 920,
    });
    expect((await call(a, 'get', '/checkout/quote')).status).toBe(400);
  });
});

describe('coupons on the cart', () => {
  it('PDF 04/05: apply ARMART10 (any case) → 10% off; replace; remove', async () => {
    addCoupon(1, 'ARMART10', { value: 10, minOrder: 50_000 });
    addCoupon(2, 'FREEDEL', { type: 'FREE_DELIVERY', value: 0 });
    const a = await cartWith([
      [1, 2],
      [2, 1],
      [3, 1],
    ]);
    const res = await call(a, 'post', '/cart/coupon', { code: ' armart10 ' });
    expect(res.status).toBe(200);
    expect(res.body.data.coupon).toEqual({
      code: 'ARMART10',
      type: 'PERCENT',
      value: 10,
      labelEn: '10% off',
      labelBn: '১০% ছাড়',
      discount: 82,
      freeDelivery: false,
    });
    expect(res.body.data.summary).toMatchObject({ subtotal: 820, discount: 82, total: 738 });
    expect(
      (await call(a, 'get', '/checkout/quote?thanaId=1003')).body.data.cart.summary.total,
    ).toBe(798);
    const free = await call(a, 'post', '/cart/coupon', { code: 'FREEDEL' });
    expect(free.body.data.coupon).toMatchObject({
      code: 'FREEDEL',
      labelEn: 'Free delivery',
      freeDelivery: true,
    });
    expect(
      (await call(a, 'get', '/checkout/quote?thanaId=1003')).body.data.cart.summary,
    ).toMatchObject({ deliveryCharge: 0, total: 820 });
    const off = await a.delete('/api/v1/cart/coupon').set('X-Forwarded-For', ip);
    expect(off.body.data).toMatchObject({
      coupon: null,
      couponRemoved: null,
      summary: { discount: 0, total: 820 },
    });
  });

  it('PDF 32 messages: unknown, expired, scheduled, switched off, used up, below minimum, out of scope, empty cart', async () => {
    const past = new Date('2020-01-01');
    const future = new Date('2099-01-01');
    addCoupon(1, 'OLD', { endsAt: past });
    addCoupon(2, 'SOON', { startsAt: future });
    addCoupon(3, 'OFF', { isActive: false });
    addCoupon(4, 'GONE', { usageLimit: 5, usedCount: 5 });
    addCoupon(5, 'BIG', { minOrder: 100_000 });
    addCoupon(6, 'HONEY', { scope: 'CATEGORIES', categoryIds: [99] });
    const empty = request.agent(app);
    expect((await call(empty, 'post', '/cart/coupon', { code: 'BIG' })).body.error.message).toBe(
      'Add something to your cart first',
    );
    const a = await cartWith([[1, 2]]);
    const msg = async (code: string) => {
      const res = await call(a, 'post', '/cart/coupon', { code });
      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe('COUPON_INVALID');
      return res.body.error.message as string;
    };
    for (const code of ['NOPE', 'OLD', 'SOON', 'OFF'])
      expect(await msg(code)).toBe('This coupon code is not valid or has expired');
    expect(await msg('GONE')).toBe('This coupon code has been fully used');
    expect(await msg('BIG')).toBe('Add ৳640 more to use this code');
    expect(await msg('HONEY')).toBe('This code does not apply to the items in your cart');
    expect((await call(a, 'post', '/cart/coupon', { code: '' })).status).toBe(400);
  });

  it('category scope includes sub-categories', async () => {
    cartState.categories = [{ id: 20, parentId: 5 }];
    addCoupon(1, 'SPICE20', { value: 20, scope: 'CATEGORIES', categoryIds: [5] });
    const a = await cartWith([
      [1, 1],
      [2, 1],
    ]);
    expect(
      (await call(a, 'post', '/cart/coupon', { code: 'SPICE20' })).body.data.summary.discount,
    ).toBe(28);
  });

  it('a coupon that stops working is taken off and explained once', async () => {
    addCoupon(1, 'ARMART10', { minOrder: 50_000 });
    const a = await cartWith([[3, 2]]);
    await call(a, 'post', '/cart/coupon', { code: 'ARMART10' });
    const line = (await call(a, 'get', '/cart')).body.data.items[0].id as number;
    const res = await a
      .patch(`/api/v1/cart/items/${String(line)}`)
      .set('X-Forwarded-For', ip)
      .send({ quantity: 1 });
    expect(res.body.data).toMatchObject({
      coupon: null,
      couponRemoved: { code: 'ARMART10', reason: 'Add ৳180 more to use this code' },
    });
    expect((await call(a, 'get', '/cart')).body.data.couponRemoved).toBeNull();
  });

  it("a signed-in customer's phone that used the code already is refused at once", async () => {
    addCoupon(1, 'ARMART10');
    const a = await cartWith([[1, 2]]);
    await call(a, 'post', '/auth/register', {
      name: 'Rahima Akter',
      email: 'r@example.com',
      password: 'armart-demo-123',
    });
    const id = fakeDb.customer.rows()[0]?.id ?? 0;
    cartState.phones.set(id, '01712345678');
    cartState.redemptions.add('1:01712345678');
    expect((await call(a, 'post', '/cart/coupon', { code: 'ARMART10' })).body.error.message).toBe(
      'You have already used this coupon code',
    );
  });
});

describe('place an order (COD)', () => {
  it('PDF 05: guest order with ARMART10 → 201, order AR-10001, cart emptied by the transaction, SMS', async () => {
    addCoupon(1, 'ARMART10', { minOrder: 50_000 });
    const a = await cartWith([
      [1, 2],
      [2, 1],
      [3, 1],
    ]);
    await call(a, 'post', '/cart/coupon', { code: 'ARMART10' });
    const res = await checkout(a, {
      phone: '+880 1712-345678',
      expectedTotal: 798,
      note: 'After 5 pm',
      email: 'Rahima@Example.com',
    });
    expect(res.status).toBe(201);
    expect(res.body.data.confirmationToken).toMatch(/^[0-9a-f]{64}$/);
    expect(res.body.data.order).toMatchObject({
      orderNo: 'AR-10001',
      status: 'PENDING',
      paymentStatus: 'UNPAID',
      paymentMethod: 'COD',
      phone: '01712345678',
      email: 'rahima@example.com',
      address: {
        addressLine: 'House 12, Road 5',
        thana: { nameEn: 'Dhanmondi' },
        district: { nameEn: 'Dhaka' },
      },
      zone: { nameEn: 'Inside Dhaka', etaEn: '24 hours' },
      subtotal: 820,
      discount: 82,
      deliveryCharge: 60,
      total: 798,
      couponCode: 'ARMART10',
      note: 'After 5 pm',
    });
    expect(res.body.data.order.items).toHaveLength(3);
    const placed = checkoutState.orders[0]?.input;
    expect(placed).toMatchObject({
      customerId: null,
      status: 'PENDING',
      paymentDueAt: null,
      subtotal: 82_000,
      discount: 8_200,
      total: 79_800,
      coupon: { id: 1, code: 'ARMART10' },
    });
    expect(placed?.lines.map((l) => [l.variantId, l.quantity, l.unitPrice, l.isPreorder])).toEqual([
      [1, 2, 18000, false],
      [2, 1, 14000, false],
      [3, 1, 32000, false],
    ]);
    expect(
      logLines.some(
        (l) =>
          (l.sms as { text?: string } | undefined)?.text ===
          'AR Mart: your order AR-10001 is placed. Total ৳798. We will call you to confirm.',
      ),
    ).toBe(true);
  });

  it('the same checkoutId again → 200 with the same order and token (no second order)', async () => {
    const a = await cartWith([
      [1, 2],
      [3, 1],
    ]);
    const b = body({ expectedTotal: 740 });
    const first = await call(a, 'post', '/checkout', b);
    const again = await call(a, 'post', '/checkout', b);
    expect([first.status, again.status]).toEqual([201, 200]);
    expect(again.body.data).toEqual(first.body.data);
    expect(checkoutState.orders).toHaveLength(1);
    const other = await cartWith([[1, 1]]);
    await call(other, 'post', '/auth/register', {
      name: 'Someone',
      email: 's@example.com',
      password: 'armart-demo-123',
    });
    expect((await call(other, 'post', '/checkout', b)).status).toBe(409);
  });

  it('refuses: empty cart, below minimum, total changed, sold-out line, unavailable method, no terms', async () => {
    expect((await checkout(request.agent(app))).body.error.code).toBe('CART_EMPTY');
    addVariant(9, { price: 15000 });
    expect(
      (await checkout(await cartWith([[9, 1]]), { expectedTotal: 210 })).body.error,
    ).toMatchObject({ code: 'MINIMUM_ORDER_NOT_MET', message: 'The minimum order is ৳200' });
    const a = await cartWith([
      [1, 2],
      [3, 1],
    ]);
    const changed = await checkout(a, { expectedTotal: 700 });
    expect(changed.status).toBe(409);
    expect(changed.body.error).toMatchObject({
      code: 'PRICE_CHANGED',
      message: 'The total is now ৳740. Please check and confirm again',
    });
    expect(changed.body.error.details.cart.summary.total).toBe(740);
    for (const method of ['CARD', 'BKASH']) {
      expect(
        (await checkout(a, { paymentMethod: method, expectedTotal: 740 })).body.error.code,
      ).toBe('PAYMENT_METHOD_UNAVAILABLE');
    }
    expect((await checkout(a, { acceptTerms: false, expectedTotal: 740 })).body.error.code).toBe(
      'VALIDATION_ERROR',
    );
    const v3 = cartState.variants.get(3);
    if (v3) v3.stock = 0;
    expect((await checkout(a, { expectedTotal: 740 })).body.error).toMatchObject({
      code: 'CART_CHANGED',
    });
    expect(checkoutState.orders).toHaveLength(0);
  });

  it('sold out in the last moment (transaction) → 409 OUT_OF_STOCK naming the product', async () => {
    const a = await cartWith([
      [1, 2],
      [3, 1],
    ]);
    checkoutState.failNext = 'STOCK';
    checkoutState.failVariant = 3;
    const res = await checkout(a, { expectedTotal: 740 });
    expect(res.body.error).toEqual({
      code: 'OUT_OF_STOCK',
      message: 'Sorry, Product 3 just sold out. Please check your cart',
    });
  });

  it('coupon already used by this phone → 409 and the coupon is taken off the cart', async () => {
    addCoupon(1, 'ARMART10');
    const a = await cartWith([
      [1, 2],
      [3, 1],
    ]);
    await call(a, 'post', '/cart/coupon', { code: 'ARMART10' });
    cartState.redemptions.add('1:01712345678');
    const res = await checkout(a, { expectedTotal: 674 });
    expect(res.body.error).toMatchObject({
      code: 'COUPON_INVALID',
      message: 'You have already used this coupon code',
    });
    expect(res.body.error.details.cart.summary.total).toBe(740); // without the coupon
    expect((await call(a, 'get', '/cart')).body.data.coupon).toBeNull();
    // Used up between the check and the transaction:
    cartState.redemptions.clear();
    await call(a, 'post', '/cart/coupon', { code: 'ARMART10' });
    checkoutState.failNext = 'COUPON_USED_UP';
    expect((await checkout(a, { expectedTotal: 672 })).body.error.message).toBe(
      'This coupon code has been fully used',
    );
    expect((await call(a, 'get', '/cart')).body.data.coupon).toBeNull();
  });

  it('a blocked account cannot order, although its login token is still valid', async () => {
    const a = await cartWith([[1, 2]]);
    await call(a, 'post', '/auth/register', {
      name: 'Rahima Akter',
      email: 'blocked@example.com',
      password: 'armart-demo-123',
    });
    const id = fakeDb.customer.rows()[0]?.id;
    await fakeDb.customer.update({ where: { id }, data: { status: 'BLOCKED' } });
    const res = await checkout(a, { expectedTotal: 380 });
    expect([res.status, res.body.error.code]).toEqual([403, 'ACCOUNT_BLOCKED']);
    expect(checkoutState.orders).toHaveLength(0);
  });

  it('customers: a saved address (only their own), or a new one saved to the book', async () => {
    const a = await cartWith([
      [1, 2],
      [3, 1],
    ]);
    await call(a, 'post', '/auth/register', {
      name: 'Rahima Akter',
      email: 'r@example.com',
      password: 'armart-demo-123',
    });
    const customerId = fakeDb.customer.rows()[0]?.id;
    const saved = await fakeDb.address.create({
      data: {
        customerId,
        label: 'HOME',
        recipientName: 'Rahima',
        phone: '01712345678',
        divisionId: 6,
        districtId: 47,
        thanaId: 1,
        addressLine: 'Bank Colony, Savar',
        isDefault: true,
      },
    });
    const guest = await cartWith([
      [1, 2],
      [3, 1],
    ]);
    expect(
      (await checkout(guest, { address: { addressId: saved.id }, expectedTotal: 780 })).status,
    ).toBe(404);
    const res = await checkout(a, { address: { addressId: saved.id }, expectedTotal: 780 });
    expect(res.status).toBe(201);
    expect(res.body.data.order).toMatchObject({
      zone: { nameEn: 'Dhaka suburbs' },
      deliveryCharge: 100,
      address: { addressLine: 'Bank Colony, Savar' },
    });
    expect(checkoutState.orders[0]?.input.customerId).toBe(customerId);

    await call(a, 'post', '/cart/items', { variantId: 1, quantity: 2 });
    const second = await checkout(a, {
      expectedTotal: 420,
      address: {
        divisionId: 6,
        districtId: 47,
        thanaId: 1003,
        addressLine: 'Road 27, Dhanmondi',
        saveAddress: { label: 'OTHER' },
      },
    });
    expect(second.status).toBe(201);
    expect(fakeDb.address.rows().map((r) => r.addressLine)).toEqual([
      'Bank Colony, Savar',
      'Road 27, Dhanmondi',
    ]);
  });

  it('5 orders per phone an hour; rejected tries do not count', async () => {
    const phone = '01999999999'; // only this test uses it (the limit counts per phone)
    const order = () => checkout(cart(), { phone, expectedTotal: 740 });
    let cart: () => Agent = () => request.agent(app);
    for (let i = 0; i < 6; i++) await checkout(request.agent(app), { phone, expectedTotal: 1 });
    for (let i = 0; i < 6; i++) {
      ip = `10.6.${String(n)}.${String(i)}`;
      const a = await cartWith([
        [1, 2],
        [3, 1],
      ]);
      cart = () => a;
      expect((await order()).status).toBe(i < 5 ? 201 : 429);
    }
  });
});
