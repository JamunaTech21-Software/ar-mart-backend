import type { z } from 'zod';

import { errorResponses, registry, successResponse } from '../../docs/registry.js';
import {
  CustomerLookupSchema,
  LookupQuery,
  ManualOrderBody,
  ManualOrderCreatedSchema,
  ManualQuoteBody,
  ManualQuoteSchema,
} from './manual-orders.schemas.js';

const json = (schema: z.ZodType) => ({ content: { 'application/json': { schema } } });

registry.registerPath({
  method: 'get',
  path: '/api/v1/admin/customers/lookup',
  tags: ['Admin'],
  summary: 'Find a customer by phone number',
  description:
    'For the manual order: call it once the number is complete. A new number is not an error: name and address are null.',
  request: { query: LookupQuery },
  responses: {
    200: { description: 'The customer', ...json(successResponse(CustomerLookupSchema)) },
    ...errorResponses(400, 401, 403, 429),
  },
});

registry.registerPath({
  method: 'post',
  path: '/api/v1/admin/orders/quote',
  tags: ['Admin'],
  summary: 'Price a manual order',
  description:
    'Saves nothing: call it after every change of items, thana, coupon or phone. Prices, flash sales, coupon, free delivery and ' +
    'minimum order as in the shop. A quantity above the stock comes back lowered (`issue: QUANTITY_REDUCED`).',
  request: { body: json(ManualQuoteBody) },
  responses: {
    200: { description: 'Prices', ...json(successResponse(ManualQuoteSchema)) },
    ...errorResponses(400, 401, 403, 404, 429),
  },
});

registry.registerPath({
  method: 'post',
  path: '/api/v1/admin/orders',
  tags: ['Admin'],
  summary: 'Enter an order for a customer',
  description:
    'Cash on delivery. Takes the stock and the coupon use like a shop order; if the number belongs to an account, the order appears ' +
    'there. If price, stock or coupon changed → 409 (PRICE_CHANGED, CART_CHANGED, OUT_OF_STOCK, COUPON_INVALID), mostly with the new ' +
    '`details.cart`: show it and let staff save again with the same `checkoutId`. The hourly limits of the shop do not apply.',
  request: { body: json(ManualOrderBody) },
  responses: {
    201: { description: 'The new order', ...json(successResponse(ManualOrderCreatedSchema)) },
    200: {
      description: 'This form was already saved: the same order',
      ...json(successResponse(ManualOrderCreatedSchema)),
    },
    ...errorResponses(400, 401, 403, 404, 409, 429),
  },
});
