import request from 'supertest';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { createApp } from '../../app.js';
import type { PrismaClient } from '../../generated/prisma/client.js';
import { resetFakeDb } from '../../test/fake-auth-db.js';
import { addCoupon, addVariant, cartState, resetFakeCart } from '../../test/fake-cart-repo.js';
import {
  checkoutState,
  fakeCheckoutRepo,
  resetFakeCheckout,
} from '../../test/fake-checkout-repo.js';
import { staffCookie } from '../../test/staff-login.js';
import type * as CheckoutRepository from '../checkout/checkout.repository.js';
import { OrderConflict } from '../checkout/checkout.repository.js';
import { clearLocationCache } from '../locations/locations.service.js';
import { sendSms } from '../messaging/sms.service.js';
import { ManualOrderBody, ManualQuoteBody } from './manual-orders.schemas.js';
import { createManualOrder, lookupCustomer, quoteManualOrder } from './manual-orders.service.js';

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
vi.mock('../checkout/zones.service.js', () => ({
  zoneForThana: () => Promise.resolve({ id: 1, nameEn: 'Inside Dhaka', charge: 6000, etaDays: 1 }),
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

const PLACE = { divisionId: 6, districtId: 47, thanaId: 1003, addressLine: 'House 12, Road 5' };
const accounts = [{ id: 5, phone: '01712345678', name: 'Rahima', addresses: [PLACE] }];
const made = (match: (o: (typeof checkoutState.orders)[number]) => boolean) => {
  const o = checkoutState.orders.findLast(match);
  return o && { ...o.row, history: [{ adminUserId: o.input.adminUserId }] };
};
const db = {
  division: { findMany: () => Promise.resolve([{ id: 6, nameBn: 'ঢাকা', nameEn: 'Dhaka' }]) },
  district: {
    findMany: () => Promise.resolve([{ id: 47, divisionId: 6, nameBn: 'ঢাকা', nameEn: 'Dhaka' }]),
  },
  thana: {
    findMany: () =>
      Promise.resolve([
        { id: 1003, districtId: 47, nameBn: 'ধ', nameEn: 'Dhanmondi', isCityArea: true },
      ]),
  },
  customer: {
    findUnique: ({ where }: { where: { phone: string } }) =>
      Promise.resolve(accounts.find((a) => a.phone === where.phone) ?? null),
  },
  order: {
    findUnique: ({ where }: { where: { checkoutId?: string; orderNo?: string } }) =>
      Promise.resolve(
        made((o) =>
          where.checkoutId === undefined
            ? o.row.orderNo === where.orderNo
            : o.input.checkoutId === where.checkoutId,
        ) ?? null,
      ),
    findFirst: ({ where }: { where: { phone: string } }) =>
      Promise.resolve(made((o) => o.row.phone === where.phone) ?? null),
    count: () => Promise.resolve(checkoutState.orders.length),
  },
} as unknown as PrismaClient;

const ID = '0b0f4c2e-6a5e-4c58-9f0e-2d7f0b8e2a11';
const body = (over: object = {}) => ({
  checkoutId: ID,
  name: 'Rahima Akter',
  phone: '+880 1712-345678',
  address: PLACE,
  items: [
    { variantId: 1, quantity: 2 },
    { variantId: 2, quantity: 1 },
  ],
  expectedTotal: 560,
  confirm: true,
  sendSms: true,
  ...over,
});
const create = (over: object = {}, staffId = 7) =>
  createManualOrder(db, staffId, ManualOrderBody.parse(body(over)));
const failed = (over: object = {}) => create(over).catch((e: unknown) => e);
const quote = (over: object = {}) =>
  quoteManualOrder(db, ManualQuoteBody.parse({ items: body().items, ...over }));
const sms = vi.mocked(sendSms);

beforeEach(() => {
  resetFakeDb();
  resetFakeCart();
  resetFakeCheckout();
  clearLocationCache();
  sms.mockReset().mockResolvedValue();
  addVariant(1, { price: 18000, stock: 5 });
  addVariant(2, { price: 14000 });
});

describe('prices', () => {
  it('are the shop prices, before and after the address is known', async () => {
    const before = await quote();
    expect(before.zone).toBeNull();
    expect(before.cart.summary).toMatchObject({ subtotal: 500, deliveryCharge: null, total: 500 });
    const after = await quote({ thanaId: 1003 });
    expect(after.zone).toMatchObject({ nameEn: 'Inside Dhaka', charge: 60 });
    expect(after.cart.summary).toMatchObject({ deliveryCharge: 60, total: 560, canCheckout: true });
    expect(after.cart.items.map((i) => i.id)).toEqual([1, 2]);
  });

  it('lower what is not in stock and name a size that is gone', async () => {
    const { cart } = await quote({ items: [{ variantId: 1, quantity: 9 }] });
    expect(cart.items[0]).toMatchObject({ quantity: 5, maxQuantity: 5, issue: 'QUANTITY_REDUCED' });
    await expect(
      quote({
        items: [
          { variantId: 1, quantity: 1 },
          { variantId: 99, quantity: 1 },
        ],
      }),
    ).rejects.toMatchObject({ status: 400, details: [{ path: 'items.1.variantId' }] });
  });

  it('coupon: applied, or why not in words for staff', async () => {
    addCoupon(1, 'ARMART10', { value: 10 });
    cartState.redemptions.add('1:01712345678');
    expect((await quote({ couponCode: ' armart10 ' })).cart.summary.discount).toBe(50);
    const reason = async (over: object) => (await quote(over)).cart.couponRemoved;
    expect(await reason({ couponCode: 'ARMART10', phone: '01712345678' })).toEqual({
      code: 'ARMART10',
      reason: 'This customer has already used this coupon code',
    });
    expect(await reason({ couponCode: 'nope' })).toMatchObject({ code: 'NOPE' });
    expect(await reason({ couponCode: '' })).toBeNull();
  });
});

describe('saving', () => {
  it('makes a COD order for the account of this number, confirmed by this staff member', async () => {
    const r = await create();
    expect(r).toMatchObject({ created: true, sms: 'SENT' });
    expect(checkoutState.orders[0]?.input).toMatchObject({
      customerId: 5,
      phone: '01712345678',
      paymentMethod: 'COD',
      status: 'CONFIRMED',
      adminUserId: 7,
      cartId: null,
      ip: null,
      total: 56000,
    });
    expect(sms.mock.calls[0]?.[1]).toMatch(/is confirmed\. Total Tk 560, pay on delivery\.$/);
  });

  it('without confirm it waits; a new number has no account', async () => {
    await create({ confirm: false, phone: '01811111111' });
    expect(checkoutState.orders[0]?.input).toMatchObject({ status: 'PENDING', customerId: null });
    expect(sms.mock.calls[0]?.[1]).toMatch(/is placed\. Total Tk 560, pay on delivery\.$/);
  });

  it('the same form twice makes one order and one SMS', async () => {
    const first = await create();
    expect(await create()).toEqual({ ...first, created: false, sms: 'NONE' });
    expect(checkoutState.orders).toHaveLength(1);
    expect(sms).toHaveBeenCalledTimes(1);
    await expect(create({}, 8)).rejects.toMatchObject({ status: 409 });
  });

  it('a double click where the first one took the last item is not an error', async () => {
    const real = fakeCheckoutRepo.placeOrder;
    // The first click is saved while the second one is waiting for the same stock.
    const spy = vi.spyOn(fakeCheckoutRepo, 'placeOrder').mockImplementationOnce(async (d, o) => {
      await real(d, o);
      throw new OrderConflict('STOCK', 1);
    });
    expect(await create()).toMatchObject({ created: false, sms: 'NONE' });
    spy.mockRestore();
    expect(checkoutState.orders).toHaveLength(1);
  });

  it('shows a changed price, stock or coupon before anything is saved', async () => {
    expect(await failed({ expectedTotal: 500 })).toMatchObject({
      status: 409,
      code: 'PRICE_CHANGED',
      details: { cart: { summary: { total: 560 } } },
    });
    expect(await failed({ items: [{ variantId: 1, quantity: 6 }] })).toMatchObject({
      code: 'CART_CHANGED',
    });
    expect(await failed({ couponCode: 'NOPE' })).toMatchObject({ code: 'COUPON_INVALID' });
    addVariant(3, { price: 10000 });
    expect(
      await failed({ items: [{ variantId: 3, quantity: 1 }], expectedTotal: 160 }),
    ).toMatchObject({ status: 400, code: 'MINIMUM_ORDER_NOT_MET' });
    checkoutState.failVariant = 1;
    for (const [reason, code] of [
      ['STOCK', 'OUT_OF_STOCK'],
      ['FLASH_SALE', 'PRICE_CHANGED'],
      ['COUPON_USED_UP', 'COUPON_INVALID'],
      ['COUPON_USED_BY_PHONE', 'COUPON_INVALID'],
    ] as const) {
      checkoutState.failNext = reason;
      expect(await failed()).toMatchObject({ status: 409, code });
    }
    expect(await failed({ address: { ...PLACE, districtId: 1 } })).toMatchObject({ status: 400 });
    expect(checkoutState.orders).toHaveLength(0);
    expect(sms).not.toHaveBeenCalled();
  });

  it('refuses the same size twice, no items, and no address', () => {
    const paths = (over: object) =>
      ManualOrderBody.safeParse(body(over)).error?.issues.map((i) => i.path.join('.'));
    const item = { variantId: 1, quantity: 1 };
    expect(paths({ items: [item, item] })).toEqual(['items.1.variantId']);
    expect(paths({ items: [] })).toEqual(['items']);
    expect(paths({ address: undefined, phone: '123' })).toEqual(['phone', 'address']);
  });
});

describe('phone lookup', () => {
  it('last order first, then the account, else empty', async () => {
    const account = await lookupCustomer(db, '01712345678');
    expect(account).toMatchObject({ customerId: 5, name: 'Rahima' });
    expect(account.address).toMatchObject({ addressLine: 'House 12, Road 5', thana: { id: 1003 } });
    await create({ address: { ...PLACE, addressLine: 'New house 9' } });
    expect(await lookupCustomer(db, '01712345678')).toMatchObject({
      name: 'Rahima Akter',
      address: { addressLine: 'New house 9' },
    });
    expect(await lookupCustomer(db, '01899999999')).toMatchObject({
      customerId: null,
      name: null,
      address: null,
    });
  });
});

describe('routes', () => {
  const app = createApp();
  const P = '/api/v1/admin';

  it('need a login and correct input', async () => {
    const lookup = (phone: string) => request(app).get(`${P}/customers/lookup?phone=${phone}`);
    expect((await lookup('01712345678')).status).toBe(401);
    for (const path of ['/orders', '/orders/quote']) {
      expect(
        (
          await request(app)
            .post(P + path)
            .send(body())
        ).status,
      ).toBe(401);
    }
    const cookie = await staffCookie('STORE_MANAGER');
    expect((await lookup('0171').set('Cookie', cookie)).status).toBe(400);
    for (const path of ['/orders', '/orders/quote']) {
      const res = await request(app)
        .post(P + path)
        .set('Cookie', cookie)
        .send({ items: [] });
      expect(res.status).toBe(400);
    }
  });
});
