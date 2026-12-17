import { errorResponses, registry, successResponse } from '../../docs/registry.js';
import {
  CheckoutBody,
  CheckoutOptionsSchema,
  PayOrderSchema,
  PlacedOrderSchema,
  QuoteQuerySchema,
  QuoteSchema,
} from './checkout.schemas.js';
import { OrderNoParams, PayOrderBody } from '../payments/payments.schemas.js';

const json = (schema: Parameters<typeof successResponse>[0], description: string) => ({
  description,
  content: { 'application/json': { schema: successResponse(schema) } },
});
const WHO =
  'Guests and customers (same cart rules as /cart: an expired login → 401, refresh and retry).';

registry.registerPath({
  method: 'get',
  path: '/api/v1/checkout/options',
  tags: ['Checkout'],
  summary: 'Checkout options',
  description:
    'Zone cards, payment methods and amounts for PDF 05. Payment methods with `available: false` (bKash, Nagad; Card when the server has no Stripe keys) ' +
    'are shown as "coming soon" and cannot be chosen.',
  responses: { 200: json(CheckoutOptionsSchema, 'Options'), ...errorResponses(429) },
});

registry.registerPath({
  method: 'get',
  path: '/api/v1/checkout/quote',
  tags: ['Checkout'],
  summary: 'Price for an address',
  description:
    'Call when the thana is chosen (or changes): the matching zone (select its card, grey the others) and the cart with ' +
    `the delivery charge filled in. Unknown thana → 404. ${WHO}`,
  request: { query: QuoteQuerySchema },
  responses: {
    200: json(QuoteSchema, 'Zone and priced cart'),
    ...errorResponses(400, 401, 404, 429),
  },
});

registry.registerPath({
  method: 'post',
  path: '/api/v1/checkout',
  tags: ['Checkout'],
  summary: 'Place the order',
  description: [
    'Places the order from the cart (cash on delivery or card). Prices, stock and the coupon are checked again on the server; the ' +
      'cart is emptied; an SMS with the order number is sent (card: once it is paid).',
    '**Card:** the order starts as `AWAITING_PAYMENT` with its stock held, and `payment.clientSecret` is for ' +
      'stripe.confirmPayment(). Not paid in 30 minutes → cancelled. `payment: null` with status `AWAITING_PAYMENT` means Stripe ' +
      'could not be reached: offer "Try again" (POST /orders/{orderNo}/payment).',
    '`checkoutId`: make it once per checkout page (crypto.randomUUID()). Sending the same one again (double click, retry after a ' +
      'network error) returns the same order with 200 instead of a second order.',
    'Errors (show error.message; for 409s `details.cart` is the current cart to show): 400 `CART_EMPTY`, ' +
      '`MINIMUM_ORDER_NOT_MET`, `PAYMENT_METHOD_UNAVAILABLE`, `VALIDATION_ERROR` (fields); 404 saved address not found; 409 ' +
      '`CART_CHANGED` (an item sold out or changed), `PRICE_CHANGED` (total differs from `expectedTotal`, or a flash sale ' +
      'ended), `OUT_OF_STOCK` (sold out at the last moment), `COUPON_INVALID` (taken off the cart). 429 after 10 orders per IP ' +
      'or 5 per phone an hour.',
    WHO,
  ].join('\n\n'),
  request: { body: { content: { 'application/json': { schema: CheckoutBody } } } },
  responses: {
    201: json(PlacedOrderSchema, 'Order placed'),
    200: json(PlacedOrderSchema, 'Already placed with this checkoutId'),
    ...errorResponses(400, 401, 404, 409, 429),
  },
});

registry.registerPath({
  method: 'post',
  path: '/api/v1/orders/{orderNo}/payment',
  tags: ['Checkout'],
  summary: 'Pay a card order again, or check it',
  description: [
    'Call it after stripe.confirmPayment() succeeds (the answer is then `payment: null`, `order.paymentStatus: PAID`, without ' +
      'waiting for the webhook), and for "Try again" after a declined card (the same `clientSecret` again: one order is never ' +
      'charged twice).',
    'Errors: 404 wrong order number or token; 409 `PAYMENT_EXPIRED` (cancelled, not paid in time: the customer orders again); ' +
      '503 Stripe could not be reached.',
  ].join('\n\n'),
  request: {
    params: OrderNoParams,
    body: { content: { 'application/json': { schema: PayOrderBody } } },
  },
  responses: {
    200: json(PayOrderSchema, 'The order, and its payment if still needed'),
    ...errorResponses(400, 404, 409, 429, 503),
  },
});
