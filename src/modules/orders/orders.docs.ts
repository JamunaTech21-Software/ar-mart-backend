import { z } from 'zod';

import { config } from '../../config/env.js';
import { errorResponses, registry, successResponse } from '../../docs/registry.js';
import { OrderNoParams } from '../payments/payments.schemas.js';
import {
  ChangeStatusBody,
  OrderDetailSchema,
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
