import { z } from 'zod';

import { errorResponses, registry, successResponse } from '../../docs/registry.js';
import { DashboardSchema, SalesDaySchema, SalesQuery } from './dashboard.schemas.js';

const SALES =
  'Sales are placed orders: orders received in the period (cash on delivery at once, card when paid), ' +
  'except cancelled and returned ones. Days are Bangladesh days (UTC+6). Money in Taka. ';

registry.registerPath({
  method: 'get',
  path: '/api/v1/admin/dashboard',
  tags: ['Admin'],
  summary: 'Dashboard (PDF 12)',
  description:
    SALES +
    'Cards: today against yesterday up to the same time; pending orders of all days; sizes at or below their ' +
    'low-stock number. Orders by status: the last 7 days, Packed counted as Confirmed. Top products: last 30 ' +
    'days, units sold per size. Low stock: lowest first. Recent orders: GET /admin/orders?limit=6.',
  responses: {
    200: {
      description: 'OK',
      content: { 'application/json': { schema: successResponse(DashboardSchema) } },
    },
    ...errorResponses(401, 403, 429),
  },
});

registry.registerPath({
  method: 'get',
  path: '/api/v1/admin/dashboard/sales',
  tags: ['Admin'],
  summary: 'Daily sales (7D, 14D, 30D)',
  description:
    SALES + 'One entry per day, oldest first, days without orders included; today is last.',
  request: { query: SalesQuery },
  responses: {
    200: {
      description: 'OK',
      content: { 'application/json': { schema: successResponse(z.array(SalesDaySchema)) } },
    },
    ...errorResponses(400, 401, 403, 429),
  },
});

registry.registerPath({
  method: 'get',
  path: '/api/v1/admin/dashboard/sales/export',
  tags: ['Admin'],
  summary: 'Export daily sales (CSV)',
  description: 'The days of GET /admin/dashboard/sales as CSV: Date, Orders, Sales (Taka).',
  request: { query: SalesQuery },
  responses: {
    200: { description: 'CSV file', content: { 'text/csv': { schema: z.string() } } },
    ...errorResponses(400, 401, 403, 429),
  },
});
