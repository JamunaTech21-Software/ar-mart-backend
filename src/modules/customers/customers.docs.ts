import { z } from 'zod';

import { errorResponses, registry, successResponse } from '../../docs/registry.js';
import {
  BlockCustomerBody,
  CustomerExportQuery,
  CustomerPageSchema,
  CustomerPhoneParams,
  CustomerRowSchema,
  CustomerSmsBody,
  CustomerSmsResultSchema,
  CustomersMetaSchema,
  CustomersQuery,
  MAX_SMS_RECIPIENTS,
} from './customers.schemas.js';

const json = (schema: z.ZodType) => ({ content: { 'application/json': { schema } } });
const tags = ['Admin'];
const ABOUT =
  'A customer is a phone number: guest orders and account orders of that number make one customer. Only received ' +
  'orders count (card orders never paid do not). ';

registry.registerPath({
  method: 'get',
  path: '/api/v1/admin/customers',
  tags,
  summary: 'Customer list with the four cards (PDF 18)',
  description:
    ABOUT +
    'Newest last order first, 20 a page. `orders` leaves out cancelled orders; `totalSpent` counts delivered orders. ' +
    '`meta.kpis` are the four cards, the same for every filter. Districts for the filter: GET /locations.',
  request: { query: CustomersQuery },
  responses: {
    200: {
      description: 'One page',
      ...json(
        z.object({
          success: z.literal(true),
          data: z.array(CustomerRowSchema),
          meta: CustomersMetaSchema,
        }),
      ),
    },
    ...errorResponses(400, 401, 403, 429),
  },
});

registry.registerPath({
  method: 'get',
  path: '/api/v1/admin/customers/export',
  tags,
  summary: 'Customers as CSV (PDF 18 "Export")',
  description: 'The current filter, at most 10,000 rows. UTF-8 with BOM, so Excel shows Bangla.',
  request: { query: CustomerExportQuery },
  responses: {
    200: { description: 'CSV file', content: { 'text/csv': { schema: z.string() } } },
    ...errorResponses(400, 401, 403, 429),
  },
});

registry.registerPath({
  method: 'post',
  path: '/api/v1/admin/customers/sms',
  tags,
  summary: 'Send one SMS to customers (PDF 18 "Send SMS")',
  description:
    `Either \`phones\` (ticked customers) or \`filter\` (everyone of the current filter), at most ${String(MAX_SMS_RECIPIENTS)} ` +
    'numbers; more → 400 with `details.total`. Each number gets it once; blocked accounts and numbers without orders are ' +
    'skipped. Up to 480 characters: the answer gives `parts`, worked out as Bangla 70 a part (67 when longer), English 160 (153). ' +
    'Every send is saved with the staff member. 20 sends an hour per staff member. Until a real SMS company is set up ' +
    'the messages are only written to the server log.',
  request: { body: json(CustomerSmsBody) },
  responses: {
    200: { description: 'Sent', ...json(successResponse(CustomerSmsResultSchema)) },
    ...errorResponses(400, 401, 403, 429),
  },
});

registry.registerPath({
  method: 'get',
  path: '/api/v1/admin/customers/{phone}',
  tags,
  summary: 'Customer page',
  description:
    ABOUT +
    'Numbers, last address, the account (null for a guest) with its saved addresses, and the orders as in the order ' +
    'list. No orders from this number → 404.',
  request: { params: CustomerPhoneParams },
  responses: {
    200: { description: 'The customer', ...json(successResponse(CustomerPageSchema)) },
    ...errorResponses(400, 401, 403, 404, 429),
  },
});

registry.registerPath({
  method: 'patch',
  path: '/api/v1/admin/customers/{phone}',
  tags,
  summary: 'Block or unblock the account',
  description:
    'Blocking signs the customer out (within 15 minutes at most on open pages) and stops sign-in and orders with that ' +
    'account. Guest orders with the number are still possible. No account → 404. Answers with the customer page.',
  request: { params: CustomerPhoneParams, body: json(BlockCustomerBody) },
  responses: {
    200: { description: 'Changed', ...json(successResponse(CustomerPageSchema)) },
    ...errorResponses(400, 401, 403, 404, 429),
  },
});
