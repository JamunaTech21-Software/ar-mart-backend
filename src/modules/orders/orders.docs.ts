import { z } from 'zod';

import { config } from '../../config/env.js';
import {
  errorResponses,
  paginatedResponse,
  registry,
  successResponse,
} from '../../docs/registry.js';
import { OrderNoParams } from '../payments/payments.schemas.js';
import {
  ChangeStatusBody,
  MyOrdersQuery,
  OrderDetailSchema,
  OrderListItemSchema,
  OrderStatsSchema,
  ReorderSchema,
  TrackedOrderSchema,
  TrackOrderBody,
} from './orders.schemas.js';

const json = (schema: Parameters<typeof successResponse>[0], description: string) => ({
  description,
  content: { 'application/json': { schema: successResponse(schema) } },
});

registry.registerPath({
  method: 'get',
  path: '/api/v1/orders/{orderNo}/confirmation',
  tags: ['Orders'],
  summary: 'Order confirmation (PDF 06)',
  description:
    'For the browser that placed the order (header `X-Order-Token` = the `confirmationToken` from POST /checkout) or the signed-in ' +
    'customer who owns it (no header needed). Anyone else, or a wrong number → 404. Never put the token in a URL. ' +
    'An expired login → 401: refresh and retry.',
  request: {
    params: OrderNoParams,
    headers: z.object({
      'x-order-token': z.string().optional().meta({ description: 'From POST /checkout' }),
    }),
  },
  responses: {
    200: json(OrderDetailSchema, 'The order and where it is'),
    ...errorResponses(400, 401, 404, 429),
  },
});

registry.registerPath({
  method: 'get',
  path: '/api/v1/orders/{orderNo}/invoice',
  tags: ['Orders'],
  summary: 'Printable invoice (HTML)',
  description:
    'One self-contained HTML page (A4), with the same access rule as the confirmation. Fetch it as text and print it from a hidden ' +
    'iframe (`srcdoc`). Errors are JSON as usual. A card order that is not paid yet → 409.',
  request: {
    params: OrderNoParams,
    headers: z.object({
      'x-order-token': z.string().optional().meta({ description: 'From POST /checkout' }),
    }),
  },
  responses: {
    200: { description: 'The invoice', content: { 'text/html': { schema: z.string() } } },
    ...errorResponses(400, 401, 404, 409, 429),
  },
});

registry.registerPath({
  method: 'post',
  path: '/api/v1/orders/track',
  tags: ['Orders'],
  summary: 'Track an order (PDF 07)',
  description:
    'Order number and the phone number of the order. Returns no name, phone or address. A wrong number or phone → 404 with one ' +
    'message for both. 10 wrong tries per order number or phone in 15 minutes → 429. Sample order: #AR-10480 / 01812345678.',
  request: { body: { content: { 'application/json': { schema: TrackOrderBody } } } },
  responses: {
    200: json(TrackedOrderSchema, 'The order and where it is'),
    ...errorResponses(400, 404, 429),
  },
});

const SIGNED_IN = 'Signed-in customers only: 401 → POST /auth/refresh once and retry.';

registry.registerPath({
  method: 'get',
  path: '/api/v1/me/orders',
  tags: ['Orders'],
  summary: 'My orders (PDF 09)',
  description: `The signed-in customer's orders, newest first, paged. ${SIGNED_IN}`,
  request: { query: MyOrdersQuery },
  responses: {
    200: {
      description: 'A page of orders',
      content: { 'application/json': { schema: paginatedResponse(OrderListItemSchema) } },
    },
    ...errorResponses(400, 401, 429),
  },
});

registry.registerPath({
  method: 'get',
  path: '/api/v1/me/orders/stats',
  tags: ['Orders'],
  summary: 'Order stats (PDF 09 cards)',
  description: SIGNED_IN,
  responses: { 200: json(OrderStatsSchema, 'The three numbers'), ...errorResponses(401, 429) },
});

registry.registerPath({
  method: 'get',
  path: '/api/v1/me/orders/{orderNo}',
  tags: ['Orders'],
  summary: 'One of my orders',
  description: `The same answer as the confirmation. Somebody else's order → 404. ${SIGNED_IN}`,
  request: { params: OrderNoParams },
  responses: {
    200: json(OrderDetailSchema, 'The order and where it is'),
    ...errorResponses(400, 401, 404, 429),
  },
});

registry.registerPath({
  method: 'post',
  path: '/api/v1/me/orders/{orderNo}/reorder',
  tags: ['Orders'],
  summary: 'Order again',
  description:
    "Puts the order's items in the cart at today's prices, as far as they can be bought, and returns the new cart. Items already in " +
    `the cart are raised to the ordered quantity, not added on top, so a double click is safe. \`problems\` lists what is missing. ${SIGNED_IN}`,
  request: { params: OrderNoParams },
  responses: {
    200: json(ReorderSchema, 'The cart, and what could not be added'),
    ...errorResponses(400, 401, 404, 429),
  },
});

if (config.devOrderStatus) {
  registry.registerPath({
    method: 'post',
    path: '/api/v1/dev/orders/{orderNo}/status',
    tags: ['Orders'],
    summary: 'TEST TOOL: change the status of an order',
    description:
      'Only with DEV_ORDER_STATUS=true, never in production. Forward only (steps may be skipped); CANCELLED before SHIPPED (gives back ' +
      'stock and coupon); RETURNED after SHIPPED or DELIVERED; otherwise 409. DELIVERED marks a COD order as PAID.',
    request: {
      params: OrderNoParams,
      body: { content: { 'application/json': { schema: ChangeStatusBody } } },
    },
    responses: {
      200: json(OrderDetailSchema, 'The changed order'),
      ...errorResponses(400, 404, 409),
    },
  });
}
