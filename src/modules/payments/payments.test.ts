import request from 'supertest';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { createApp } from '../../app.js';
import { parseConfig } from '../../config/env.js';
import { prisma } from '../../lib/prisma.js';
import { fakeDb, resetFakeDb } from '../../test/fake-auth-db.js';
import { addVariant, resetFakeCart } from '../../test/fake-cart-repo.js';
import { checkoutState, resetFakeCheckout } from '../../test/fake-checkout-repo.js';
import { resetFakeStripe, stripeState, webhookCall } from '../../test/fake-payments.js';
import { logLines } from '../../test/logger-mock.js';
import type * as CheckoutRepository from '../checkout/checkout.repository.js';
import { clearLocationCache } from '../locations/locations.service.js';
import type * as CardGatewayModule from './card-gateway.js';
import { expireUnpaidOrders } from './payments.service.js';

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
vi.mock('./payments.repository.js', async () => {
  await import('../checkout/checkout.repository.js'); // first: fake-payments builds on its stand-in
  return { paymentsRepository: (await import('../../test/fake-payments.js')).fakePaymentsRepo };
});
vi.mock('./card-gateway.js', async (orig) => ({
  ...(await orig<typeof CardGatewayModule>()),
  cardGateway: () => lazy.gateway(),
}));
const lazy = vi.hoisted(() => ({ gateway: (): unknown => null }));
const ZONE = {
  id: 1,
  nameBn: 'ঢাকার ভিতরে',
  nameEn: 'Inside Dhaka',
  coversBn: '',
  coversEn: '',
  charge: 6000,
  etaBn: '',
  etaEn: '24 hours',
};
vi.mock('../checkout/zones.service.js', () => ({ zoneForThana: () => Promise.resolve(ZONE) }));

const app = createApp({ trustProxy: 1 });
let n = 0;
let ip = '';
const MINUTE = 60_000;
const post = (a: ReturnType<typeof request.agent>, path: string, body: object) =>
  a.post(`/api/v1${path}`).set('X-Forwarded-For', ip).send(body);
const uuid = () => `00000000-0000-4000-8000-${String(++n).padStart(12, '0')}`;

/** A guest's card order: 2 × ৳180 + ৳60 delivery = ৳420. */
async function cardOrder(o: Record<string, unknown> = {}) {
  const a = request.agent(app);
  const body = {
    checkoutId: uuid(),
    name: 'Rahima Akter',
    phone: `0171${String(1_000_000 + n)}`,
    address: { divisionId: 6, districtId: 47, thanaId: 1003, addressLine: 'House 12, Road 5' },
    paymentMethod: 'CARD',
    acceptTerms: true,
    expectedTotal: 420,
    ...o,
  };
  await post(a, '/cart/items', { variantId: 1, quantity: 2 });
  const res = await post(a, '/checkout', body);
  const data = res.body.data as {
    order: { orderNo: string };
    confirmationToken: string;
    payment: { clientSecret: string } | null;
  };
  return { a, body, res, data, intentId: `pi_${body.checkoutId}` };
}
const pay = (orderNo: string, confirmationToken: string) =>
  post(request.agent(app), `/orders/${orderNo}/payment`, { confirmationToken });
const intentOf = (id: string) => {
  const intent = stripeState.intents.get(id);
  if (!intent) throw new Error('no intent');
  return intent;
};
const hook = (call: { payload: string; signature: string }) =>
  request(app)
    .post('/api/v1/payments/stripe/webhook')
    .set('Content-Type', 'application/json')
    .set('Stripe-Signature', call.signature)
    .send(call.payload);
const lastOrder = () => {
  const row = checkoutState.orders.at(-1)?.row;
  if (!row) throw new Error('no order');
  return row;
};
const smsCount = () => logLines.filter((l) => l.sms).length;

beforeAll(async () => {
  lazy.gateway = (await import('../../test/fake-payments.js')).fakeCardGateway;
  fakeDb.division.insert([{ id: 6, nameBn: 'ঢাকা', nameEn: 'Dhaka' }]);
  fakeDb.district.insert([{ id: 47, divisionId: 6, nameBn: 'ঢাকা', nameEn: 'Dhaka' }]);
  fakeDb.thana.insert([
    { id: 1003, districtId: 47, nameBn: 'ধানমন্ডি', nameEn: 'Dhanmondi', isCityArea: true },
  ]);
  fakeDb.storeSetting.insert([
    { id: 1, freeDeliveryOver: 100_000, minimumOrder: 5_000, unpaidOrderMinutes: 30 },
  ]);
  fakeDb.paymentMethodSetting.insert(
    ['COD', 'CARD'].map((method, i) => ({ id: i + 1, method, isEnabled: true, sortOrder: i })),
  );
  clearLocationCache();
});
beforeEach(() => {
  resetFakeDb();
  resetFakeCart();
  resetFakeCheckout();
  resetFakeStripe();
  logLines.length = 0;
  ip = `10.9.0.${String(++n)}`;
  addVariant(1, { price: 18000 });
});

describe('settings', () => {
  const base = {
    DATABASE_URL: 'mysql://u:p@localhost:3306/db',
    JWT_ACCESS_SECRET: 'a'.repeat(40),
    JWT_REFRESH_SECRET: 'b'.repeat(40),
    CORS_ORIGINS: 'http://localhost:3000',
    PUBLIC_URL: 'http://localhost:4100',
  };
  it('card payments need all three keys; test and live keys are never mixed', () => {
    const all = {
      STRIPE_SECRET_KEY: 'sk_test_1',
      STRIPE_PUBLISHABLE_KEY: 'pk_test_1',
      STRIPE_WEBHOOK_SECRET: 'whsec_1',
    };
    expect(parseConfig(base).stripe).toBeNull();
    expect(parseConfig({ ...base, ...all, STRIPE_WEBHOOK_SECRET: '' }).stripe).toBeNull();
    expect(parseConfig({ ...base, ...all }).stripe).toMatchObject({ publishableKey: 'pk_test_1' });
    expect(() => parseConfig({ ...base, ...all, STRIPE_PUBLISHABLE_KEY: 'pk_live_1' })).toThrow(
      /both be test keys/,
    );
  });

  it('Card is available with its publishable key only when Stripe is set up', async () => {
    const options = async () =>
      (await request(app).get('/api/v1/checkout/options')).body.data as {
        paymentMethods: { method: string; available: boolean }[];
        stripePublishableKey: string | null;
      };
    const card = (d: { paymentMethods: { method: string; available: boolean }[] }) =>
      d.paymentMethods.find((m) => m.method === 'CARD')?.available;
    const on = await options();
    expect([card(on), on.stripePublishableKey]).toEqual([true, 'pk_test_fake']);
    stripeState.configured = false;
    const off = await options();
    expect([card(off), off.stripePublishableKey]).toEqual([false, null]);
    expect((await cardOrder()).res.body.error.code).toBe('PAYMENT_METHOD_UNAVAILABLE');
  });
});

describe('card orders', () => {
  it('order waits for payment with a 30-minute limit; no SMS yet', async () => {
    const { res, data, intentId } = await cardOrder();
    expect(res.status).toBe(201);
    expect(data.order).toMatchObject({ status: 'AWAITING_PAYMENT', paymentStatus: 'UNPAID' });
    expect(data.payment).toMatchObject({
      clientSecret: `${intentId}_secret`,
      publishableKey: 'pk_test_fake',
    });
    expect(intentOf(intentId).amount).toBe(42_000);
    const minutes = ((lastOrder().paymentDueAt?.getTime() ?? 0) - Date.now()) / MINUTE;
    expect(minutes).toBeGreaterThan(29);
    expect(minutes).toBeLessThanOrEqual(30);
    expect(smsCount()).toBe(0);
    expect(JSON.stringify(logLines)).not.toContain('_secret');
  });

  it('webhook "succeeded" → PENDING and PAID, one SMS even when Stripe repeats it', async () => {
    const { data, intentId } = await cardOrder();
    const call = webhookCall('payment_intent.succeeded', intentOf(intentId), { id: 'evt_1' });
    expect((await hook(call)).body).toEqual({ received: true });
    expect((await hook(call)).status).toBe(200);
    await hook(webhookCall('payment_intent.succeeded', intentOf(intentId)));
    expect(lastOrder()).toMatchObject({ status: 'PENDING', paymentStatus: 'PAID' });
    expect(smsCount()).toBe(1);
    expect(JSON.stringify(logLines)).toContain(
      `payment received, your order ${data.order.orderNo} is placed. Total ৳420.`,
    );
    // A late "failed" event must not undo it.
    await hook(webhookCall('payment_intent.payment_failed', intentOf(intentId)));
    expect(lastOrder().paymentStatus).toBe('PAID');
  });

  it('declined → FAILED; "Try again" gives the same client secret', async () => {
    const { data, intentId } = await cardOrder();
    await hook(webhookCall('payment_intent.payment_failed', intentOf(intentId)));
    expect(lastOrder()).toMatchObject({ status: 'AWAITING_PAYMENT', paymentStatus: 'FAILED' });
    const again = await pay(data.order.orderNo, data.confirmationToken);
    expect(again.status).toBe(200);
    expect(again.headers['cache-control']).toBe('private, no-store');
    expect(again.body.data.payment.clientSecret).toBe(data.payment?.clientSecret);
    expect(stripeState.intents.size).toBe(1);
  });

  it('paid but the webhook is late: asking for the payment settles it at once', async () => {
    const { data, intentId } = await cardOrder();
    intentOf(intentId).status = 'succeeded';
    const res = await pay(data.order.orderNo, data.confirmationToken);
    expect(res.body.data).toMatchObject({
      payment: null,
      order: { status: 'PENDING', paymentStatus: 'PAID' },
    });
    await hook(webhookCall('payment_intent.succeeded', intentOf(intentId)));
    expect(smsCount()).toBe(1);
  });

  it('only with the right token, and only for card orders', async () => {
    const { data } = await cardOrder();
    expect((await pay(data.order.orderNo, 'a'.repeat(64))).status).toBe(404);
    expect((await pay('AR-99999', data.confirmationToken)).status).toBe(404);
    const cod = await cardOrder({ paymentMethod: 'COD' });
    expect(cod.data.payment).toBeNull();
    expect((await pay(cod.data.order.orderNo, cod.data.confirmationToken)).status).toBe(400);
  });

  it('Stripe down: the order is kept, payment null, and "Try again" works later', async () => {
    stripeState.down = true;
    const { a, body, res, data } = await cardOrder();
    expect(res.status).toBe(201);
    expect(data).toMatchObject({ payment: null, order: { status: 'AWAITING_PAYMENT' } });
    expect((await pay(data.order.orderNo, data.confirmationToken)).status).toBe(503);
    stripeState.down = false;
    const repeat = await post(a, '/checkout', body);
    expect(repeat.status).toBe(200);
    expect(repeat.body.data.payment.clientSecret).toMatch(/_secret$/);
    expect(checkoutState.orders).toHaveLength(1);
  });

  it('totals under ৳100 cannot be paid by card', async () => {
    addVariant(1, { price: 1500 });
    const { res } = await cardOrder({ expectedTotal: 90 });
    expect(res.status).toBe(400);
    expect(checkoutState.orders).toHaveLength(0);
  });
});

describe('webhook safety', () => {
  it('refuses a missing, wrong or altered signature', async () => {
    const { intentId } = await cardOrder();
    const intent = intentOf(intentId);
    const good = webhookCall('payment_intent.succeeded', intent);
    const wrong = webhookCall('payment_intent.succeeded', intent, { secret: 'whsec_other' });
    expect((await hook(wrong)).status).toBe(400);
    expect((await hook({ ...good, payload: good.payload.replace('42000', '1') })).status).toBe(400);
    expect(
      (await request(app).post('/api/v1/payments/stripe/webhook').send({ type: 'x' })).status,
    ).toBe(400);
    expect(lastOrder().paymentStatus).toBe('UNPAID');
  });

  it('wrong amount or currency is never accepted; unknown orders and events are ignored', async () => {
    const { intentId } = await cardOrder();
    const intent = intentOf(intentId);
    await hook(webhookCall('payment_intent.succeeded', { ...intent, amount: 100 }));
    await hook(webhookCall('payment_intent.succeeded', { ...intent, currency: 'usd' }));
    expect(lastOrder().paymentStatus).toBe('UNPAID');
    const other = { ...intent, checkoutId: '99999999-9999-4999-8999-999999999999' };
    expect((await hook(webhookCall('payment_intent.succeeded', other))).status).toBe(200);
    expect((await hook(webhookCall('charge.refunded', intent))).status).toBe(200);
  });
});

describe('not paid in time', () => {
  const later = () => new Date(Date.now() + 31 * MINUTE);

  it('cancelled at Stripe, then here; paying is refused', async () => {
    const { data, intentId } = await cardOrder();
    expect(await expireUnpaidOrders(prisma)).toBe(0);
    expect(await expireUnpaidOrders(prisma, later())).toBe(1);
    expect(intentOf(intentId).status).toBe('canceled');
    expect(lastOrder().status).toBe('CANCELLED');
    expect((await pay(data.order.orderNo, data.confirmationToken)).body.error.code).toBe(
      'PAYMENT_EXPIRED',
    );
  });

  it('paid at the last second: the payment wins', async () => {
    const { intentId } = await cardOrder();
    intentOf(intentId).status = 'succeeded';
    expect(await expireUnpaidOrders(prisma, later())).toBe(0);
    expect(lastOrder()).toMatchObject({ status: 'PENDING', paymentStatus: 'PAID' });
  });

  it('bank still deciding, or Stripe unreachable: waits for the next run', async () => {
    const { intentId } = await cardOrder();
    intentOf(intentId).status = 'processing';
    expect(await expireUnpaidOrders(prisma, later())).toBe(0);
    stripeState.down = true;
    expect(await expireUnpaidOrders(prisma, later())).toBe(0);
    expect(lastOrder().status).toBe('AWAITING_PAYMENT');
  });

  it('money for a cancelled order is recorded and logged for a refund', async () => {
    const { intentId } = await cardOrder();
    await expireUnpaidOrders(prisma, later());
    await hook(webhookCall('payment_intent.succeeded', intentOf(intentId)));
    expect(lastOrder()).toMatchObject({ status: 'CANCELLED', paymentStatus: 'PAID' });
    expect(JSON.stringify(logLines)).toContain('refund it');
    expect(smsCount()).toBe(0);
  });
});
