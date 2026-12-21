import type { z } from 'zod';

import { errorResponses, registry, successResponse } from '../../docs/registry.js';
import { OrderNoParams } from '../payments/payments.schemas.js';
import { AdminOrderPageSchema } from './admin-order-page.schemas.js';
import {
  BulkConsignmentsBody,
  BulkConsignmentsResultSchema,
  ConsignmentCreatedSchema,
  CouriersSchema,
  CreateConsignmentBody,
  EditConsignmentBody,
} from './consignments.schemas.js';

const json = (schema: z.ZodType) => ({ content: { 'application/json': { schema } } });

registry.registerPath({
  method: 'get',
  path: '/api/v1/admin/couriers',
  tags: ['Admin'],
  summary: 'Courier partners',
  description:
    'For "Select courier partner" (PDF 14). Show the tracking code field only if `needsTrackingCode`.',
  responses: {
    200: { description: 'The partners', ...json(successResponse(CouriersSchema)) },
    ...errorResponses(401, 403, 429),
  },
});

registry.registerPath({
  method: 'post',
  path: '/api/v1/admin/orders/{orderNo}/consignment',
  tags: ['Admin'],
  summary: 'Create a consignment',
  description:
    'Saves courier, code and COD amount and moves the order to SHIPPED. Only if `consignment.canCreate`: the order must be ' +
    'confirmed or packed. Otherwise 409 with `details.reason` (the same reasons as for many orders) and a message to show. ' +
    'Safe to send twice: an order never gets two parcels.',
  request: { params: OrderNoParams, body: json(CreateConsignmentBody) },
  responses: {
    201: { description: 'The order', ...json(successResponse(ConsignmentCreatedSchema)) },
    ...errorResponses(400, 401, 403, 404, 409, 429),
  },
});

registry.registerPath({
  method: 'patch',
  path: '/api/v1/admin/orders/{orderNo}/consignment',
  tags: ['Admin'],
  summary: 'Correct a consignment',
  description:
    'Send all three fields. Only while the order is SHIPPED (`consignment.canEdit`); also for an order that was shipped without a ' +
    'courier. The change is kept in the internal log. No SMS is sent.',
  request: { params: OrderNoParams, body: json(EditConsignmentBody) },
  responses: {
    200: { description: 'The order', ...json(successResponse(AdminOrderPageSchema)) },
    ...errorResponses(400, 401, 403, 404, 409, 429),
  },
});

registry.registerPath({
  method: 'post',
  path: '/api/v1/admin/orders/consignments',
  tags: ['Admin'],
  summary: 'Send several orders to one courier',
  description:
    'Up to 50. A missing or repeated code → 400 with the path of the field (`orders.3.trackingCode`), and nothing is sent. ' +
    'Otherwise it sends what is possible and answers 200 with `done`, `failed` (reason and message) and `smsFailed`.',
  request: { body: json(BulkConsignmentsBody) },
  responses: {
    200: { description: 'Result', ...json(successResponse(BulkConsignmentsResultSchema)) },
    ...errorResponses(400, 401, 403, 429),
  },
});
