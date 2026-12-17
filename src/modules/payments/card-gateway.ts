import Stripe from 'stripe';

import { config } from '../../config/env.js';

/**
 * Card payments behind one small interface, so a local gateway (SSLCommerz, aamarPay …) can replace
 * Stripe at go-live without touching orders or checkout. Amounts are in poisha.
 */
export interface CardIntent {
  id: string;
  /** Given to the browser so it can pay this one intent. */
  clientSecret: string | null;
  /** `open`: can still be paid. `processing`: the bank is deciding. */
  status: 'open' | 'processing' | 'succeeded' | 'canceled';
  amount: number;
  currency: string;
  checkoutId: string | null;
}

export interface CardEvent {
  id: string;
  type: string;
  /** What it means for us; null = an event we don't use. */
  kind: 'succeeded' | 'failed' | 'canceled' | null;
  intent: CardIntent | null;
}

export interface CardGateway {
  readonly publishableKey: string;
  /** Asking again for the same checkoutId returns the same intent. */
  create(o: { checkoutId: string; orderNo: string; amount: number }): Promise<CardIntent>;
  get(intentId: string): Promise<CardIntent>;
  /** Cancels it if possible and returns how it really ended (it may have been paid just before). */
  cancel(intentId: string): Promise<CardIntent>;
  /** Checks the signature of a webhook call; throws if it is not really from the gateway. */
  readEvent(rawBody: Buffer, signature: string): CardEvent;
}

const KINDS: Record<string, CardEvent['kind']> = {
  'payment_intent.succeeded': 'succeeded',
  'payment_intent.payment_failed': 'failed',
  'payment_intent.canceled': 'canceled',
};

const CLOSED: Record<string, CardIntent['status']> = {
  succeeded: 'succeeded',
  canceled: 'canceled',
  processing: 'processing',
};

function toIntent(pi: Stripe.PaymentIntent): CardIntent {
  const status = CLOSED[pi.status] ?? 'open';
  return {
    id: pi.id,
    clientSecret: pi.client_secret,
    status,
    amount: status === 'succeeded' ? pi.amount_received : pi.amount,
    currency: pi.currency,
    checkoutId: pi.metadata.checkoutId ?? null,
  };
}

export function createStripeGateway(keys: {
  secretKey: string;
  publishableKey: string;
  webhookSecret: string;
}): CardGateway {
  const stripe = new Stripe(keys.secretKey, { timeout: 15_000, maxNetworkRetries: 2 });
  return {
    publishableKey: keys.publishableKey,
    async create({ checkoutId, orderNo, amount }) {
      const pi = await stripe.paymentIntents.create(
        {
          amount, // BDT has 2 decimals at Stripe, so its smallest unit is the poisha
          currency: 'bdt',
          allowed_payment_method_types: ['card'],
          description: `AR Mart order ${orderNo}`,
          metadata: { checkoutId, orderNo },
        },
        { idempotencyKey: `ar-mart-order-${checkoutId}` },
      );
      return toIntent(pi);
    },
    get: async (intentId) => toIntent(await stripe.paymentIntents.retrieve(intentId)),
    async cancel(intentId) {
      try {
        return toIntent(
          await stripe.paymentIntents.cancel(intentId, { cancellation_reason: 'abandoned' }),
        );
      } catch (e) {
        // Already paid, already cancelled or being processed: ask what it is now.
        if (!(e instanceof Stripe.errors.StripeInvalidRequestError)) throw e;
        return toIntent(await stripe.paymentIntents.retrieve(intentId));
      }
    },
    readEvent(rawBody, signature) {
      const event = stripe.webhooks.constructEvent(rawBody, signature, keys.webhookSecret);
      const kind = KINDS[event.type] ?? null;
      return {
        id: event.id,
        type: event.type,
        kind,
        intent: kind ? toIntent(event.data.object as Stripe.PaymentIntent) : null,
      };
    },
  };
}

let gateway: CardGateway | null | undefined;

/** The configured gateway, or null when the keys are not set (Card is then switched off). */
export function cardGateway(): CardGateway | null {
  gateway ??= config.stripe ? createStripeGateway(config.stripe) : null;
  return gateway;
}
