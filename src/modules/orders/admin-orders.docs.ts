import { z } from 'zod';

import { errorResponses, registry, successResponse } from '../../docs/registry.js';
import { OrderNoParams } from '../payments/payments.schemas.js';
import {
  AddNoteBody,
  AdminOrderPageSchema,
  CallLoggedSchema,
  LogCallBody,
  RefundBody,
} from './admin-order-page.schemas.js';
import {
  AdminOrderRowSchema,
  AdminOrdersMetaSchema,
  AdminOrdersQuery,
  AdminStatusBody,
  BulkOrdersBody,
  BulkOrdersResultSchema,
  InvoicesQuery,
  OrderExportQuery,
  StatusChangedSchema,
} from './admin-orders.schemas.js';

const json = (schema: z.ZodType) => ({ content: { 'application/json': { schema } } });

registry.registerPath({
  method: 'get',
  path: '/api/v1/admin/orders',
  tags: ['Admin'],
  summary: 'Order list (PDF 13)',
  description:
    'Newest first. The tab "confirmed" also holds packed orders, the same number as the card "To ship". `meta.tabs` follows the ' +
    'other filters, `meta.summary` (the four cards) does not. Card orders that were never paid are not orders yet: only ' +
    '`unpaidCards=true` shows them.',
  request: { query: AdminOrdersQuery },
  responses: {
    200: {
      description: 'One page',
      ...json(
        z.object({
          success: z.literal(true),
          data: z.array(AdminOrderRowSchema),
          meta: AdminOrdersMetaSchema,
        }),
      ),
    },
    ...errorResponses(400, 401, 403, 429),
  },
});

registry.registerPath({
  method: 'get',
  path: '/api/v1/admin/orders/export',
  tags: ['Admin'],
  summary: 'Export orders as CSV',
  description:
    'One row per order, with the tab and filters of the list. A plain link works: the answer is a download. Over 10,000 orders → 409.',
  request: { query: OrderExportQuery },
  responses: {
    200: { description: 'CSV file', content: { 'text/csv': { schema: z.string() } } },
    ...errorResponses(400, 401, 403, 409, 429),
  },
});

registry.registerPath({
  method: 'get',
  path: '/api/v1/admin/orders/invoices',
  tags: ['Admin'],
  summary: 'Print invoices',
  description:
    'One HTML page with up to 50 invoices, each on a new sheet, in the order of `orderNos`. Open it in a hidden iframe and print it, ' +
    'as with the customer invoice. Also for one order.',
  request: { query: InvoicesQuery },
  responses: {
    200: { description: 'Printable page', content: { 'text/html': { schema: z.string() } } },
    ...errorResponses(400, 401, 403, 404, 409, 429),
  },
});

registry.registerPath({
  method: 'post',
  path: '/api/v1/admin/orders/bulk',
  tags: ['Admin'],
  summary: 'Confirm or cancel several orders',
  description:
    'Up to 50. Does what is possible and answers 200 with `done`, `failed` (with the reason) and `smsFailed`. Safe to send twice.',
  request: { body: json(BulkOrdersBody) },
  responses: {
    200: { description: 'Result', ...json(successResponse(BulkOrdersResultSchema)) },
    ...errorResponses(400, 401, 403, 429),
  },
});

registry.registerPath({
  method: 'patch',
  path: '/api/v1/admin/orders/{orderNo}/status',
  tags: ['Admin'],
  summary: 'Change the status of an order',
  description:
    'Only to a status in `nextStatuses`: forward (steps may be skipped), CANCELLED before the courier has it (gives back stock, ' +
    'flash-sale units and the coupon use), RETURNED after that (with `restock: true` its items go back into stock). DELIVERED marks a COD order as paid. Not possible, or changed by ' +
    'someone else → 409: load the order again.',
  request: { params: OrderNoParams, body: json(AdminStatusBody) },
  responses: {
    200: { description: 'The changed row', ...json(successResponse(StatusChangedSchema)) },
    ...errorResponses(400, 401, 403, 404, 409, 429),
  },
});

registry.registerPath({
  method: 'get',
  path: '/api/v1/admin/orders/{orderNo}',
  tags: ['Admin'],
  summary: 'One order (PDF 14)',
  description:
    'Items, totals, customer, timeline with who did each step, call attempts and the internal log. Names, prices and images are as ' +
    'they were when the order was placed.',
  request: { params: OrderNoParams },
  responses: {
    200: { description: 'The order', ...json(successResponse(AdminOrderPageSchema)) },
    ...errorResponses(400, 401, 403, 404, 429),
  },
});

registry.registerPath({
  method: 'post',
  path: '/api/v1/admin/orders/{orderNo}/notes',
  tags: ['Admin'],
  summary: 'Add an internal note',
  description: 'For every status. Customers never see it. Answers the whole order.',
  request: { params: OrderNoParams, body: json(AddNoteBody) },
  responses: {
    201: { description: 'The order', ...json(successResponse(AdminOrderPageSchema)) },
    ...errorResponses(400, 401, 403, 404, 429),
  },
});

registry.registerPath({
  method: 'post',
  path: '/api/v1/admin/orders/{orderNo}/calls',
  tags: ['Admin'],
  summary: 'Log a phone confirmation',
  description:
    'Only while the order is PENDING. `attempt` = `calls.attempts` + 1; otherwise 409. With `result: CONFIRMED` and ' +
    '`confirmOrder: true` the order is confirmed in the same step.',
  request: { params: OrderNoParams, body: json(LogCallBody) },
  responses: {
    201: { description: 'The order', ...json(successResponse(CallLoggedSchema)) },
    ...errorResponses(400, 401, 403, 404, 409, 429),
  },
});

registry.registerPath({
  method: 'post',
  path: '/api/v1/admin/orders/{orderNo}/refund',
  tags: ['Admin'],
  summary: 'Refund an order',
  description:
    'The whole amount of a cancelled or returned order that was paid. Card payments go back to the card through Stripe; with ' +
    '`byHand: true` the refund is only recorded. Safe to send twice: the money goes back once, the second answer is 409. Refused by ' +
    'Stripe → 409 with the reason, Stripe not reachable → 503; in both cases the order stays "paid".',
  request: { params: OrderNoParams, body: json(RefundBody) },
  responses: {
    200: { description: 'The order', ...json(successResponse(AdminOrderPageSchema)) },
    ...errorResponses(400, 401, 403, 404, 409, 429, 503),
  },
});
