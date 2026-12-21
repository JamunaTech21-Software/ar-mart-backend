import Stripe from 'stripe';

import {
  type CardGateway,
  type CardIntent,
  createStripeGateway,
  RefundRefused,
} from '../modules/payments/card-gateway.js';
import type { PaymentsRepository } from '../modules/payments/payments.repository.js';
import { checkoutState } from './fake-checkout-repo.js';

/** A pretend Stripe account and payments table. Webhook signatures are checked by the real library. */
const WEBHOOK_SECRET = 'whsec_test_secret';
const keys = {
  secretKey: 'sk_test_fake',
  publishableKey: 'pk_test_fake',
  webhookSecret: WEBHOOK_SECRET,
};
const real = createStripeGateway(keys);
const stripe = new Stripe(keys.secretKey);

export const stripeState = {
  configured: true,
  down: false,
  intents: new Map<string, CardIntent>(),
  /** intent id → order id */
  saved: new Map<string, number>(),
  events: new Set<string>(),
  cancelled: [] as number[],
  refunded: new Set<string>(),
  refuseRefund: false,
};
export function resetFakeStripe(): void {
  stripeState.configured = true;
  stripeState.down = false;
  stripeState.intents.clear();
  stripeState.saved.clear();
  stripeState.events.clear();
  stripeState.cancelled = [];
  stripeState.refunded.clear();
  stripeState.refuseRefund = false;
}

const up = () => {
  if (stripeState.down) throw new Error('Stripe is unreachable');
};
const find = (id: string): CardIntent => {
  const intent = stripeState.intents.get(id);
  if (!intent) throw new Error(`No such intent ${id}`);
  return intent;
};
const gateway: CardGateway = {
  publishableKey: keys.publishableKey,
  create: ({ checkoutId, amount }) =>
    Promise.resolve().then(() => {
      up();
      const id = `pi_${checkoutId}`;
      const intent = stripeState.intents.get(id) ?? {
        id,
        clientSecret: `${id}_secret`,
        status: 'open' as const,
        amount,
        currency: 'bdt',
        checkoutId,
      };
      stripeState.intents.set(id, intent);
      return { ...intent };
    }),
  get: (id) =>
    Promise.resolve().then(() => {
      up();
      return { ...find(id) };
    }),
  cancel: (id) =>
    Promise.resolve().then(() => {
      up();
      const intent = find(id);
      if (intent.status === 'open') intent.status = 'canceled';
      return { ...intent };
    }),
  refund: (id) =>
    Promise.resolve().then(() => {
      up();
      if (stripeState.refuseRefund) throw new RefundRefused('Insufficient balance');
      if (stripeState.refunded.has(id)) return null;
      stripeState.refunded.add(id);
      return `re_${id}`;
    }),
  readEvent: (body, signature) => real.readEvent(body, signature),
};
export const fakeCardGateway = (): CardGateway | null => (stripeState.configured ? gateway : null);

/** A webhook call as Stripe would send it (signed unless `secret` is wrong). */
export function webhookCall(
  type: string,
  intent: Partial<CardIntent>,
  opts: { id?: string; secret?: string } = {},
): { payload: string; signature: string } {
  const payload = JSON.stringify({
    id: opts.id ?? `evt_${String(Math.random()).slice(2)}`,
    object: 'event',
    type,
    data: {
      object: {
        id: intent.id,
        object: 'payment_intent',
        status: type.endsWith('succeeded')
          ? 'succeeded'
          : type.endsWith('canceled')
            ? 'canceled'
            : 'requires_payment_method',
        amount: intent.amount,
        amount_received: intent.amount,
        currency: intent.currency ?? 'bdt',
        metadata: intent.checkoutId ? { checkoutId: intent.checkoutId } : {},
      },
    },
  });
  return {
    payload,
    signature: stripe.webhooks.generateTestHeaderString({
      payload,
      secret: opts.secret ?? WEBHOOK_SECRET,
    }),
  };
}

const byCheckout = (id: string) => checkoutState.orders.find((o) => o.input.checkoutId === id)?.row;
const byId = (id: number) => checkoutState.orders.find((o) => o.row.id === id)?.row;
const seen = (event: { id: string } | null) => {
  if (!event) return false;
  if (stripeState.events.has(event.id)) return true;
  stripeState.events.add(event.id);
  return false;
};

/** Same rules as the real repository (whose SQL is checked against MySQL, not here). */
export const fakePaymentsRepo: PaymentsRepository = {
  intentIds: (_db, orderId) =>
    Promise.resolve([...stripeState.saved].filter(([, o]) => o === orderId).map(([id]) => id)),
  saveIntent: (_db, orderId, intentId) => {
    if (byId(orderId)?.status !== 'AWAITING_PAYMENT') return Promise.resolve(false);
    stripeState.saved.set(intentId, orderId);
    return Promise.resolve(true);
  },
  markPaid: (_db, intent, event) => {
    if (seen(event)) return Promise.resolve({ result: 'DUPLICATE' });
    const order = byCheckout(intent.checkoutId);
    if (!order) return Promise.resolve({ result: 'UNKNOWN' });
    if (intent.currency !== 'bdt' || intent.amount !== order.total) {
      return Promise.resolve({ result: 'AMOUNT_MISMATCH', order });
    }
    if (order.paymentStatus === 'PAID') return Promise.resolve({ result: 'ALREADY' });
    const late = order.status === 'CANCELLED';
    if (!late) order.status = 'PENDING';
    order.paymentStatus = 'PAID';
    return Promise.resolve({ result: late ? 'PAID_AFTER_CANCEL' : 'PAID', order });
  },
  markFailed: (_db, intent, event) => {
    const order = byCheckout(intent.checkoutId);
    if (!seen(event) && order?.status === 'AWAITING_PAYMENT') order.paymentStatus = 'FAILED';
    return Promise.resolve();
  },
  refundFailed: (_db, intentId, event) => {
    const order = byId(stripeState.saved.get(intentId) ?? -1);
    if (seen(event) || order?.paymentStatus !== 'REFUNDED') return Promise.resolve(null);
    order.paymentStatus = 'PAID';
    return Promise.resolve(order.orderNo);
  },
  orderIdByCheckoutId: (_db, checkoutId) => Promise.resolve(byCheckout(checkoutId)?.id ?? null),
  overdue: (_db, now) =>
    Promise.resolve(
      checkoutState.orders
        .map((o) => o.row)
        .filter(
          (r) => r.status === 'AWAITING_PAYMENT' && r.paymentDueAt !== null && r.paymentDueAt < now,
        ),
    ),
  cancelUnpaid: (_db, orderId) => {
    const order = byId(orderId);
    if (order?.status !== 'AWAITING_PAYMENT') return Promise.resolve(false);
    order.status = 'CANCELLED';
    stripeState.cancelled.push(orderId);
    return Promise.resolve(true);
  },
};
