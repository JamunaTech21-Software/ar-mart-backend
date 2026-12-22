import { z } from 'zod';

import { errorResponses, registry, successResponse } from '../../docs/registry.js';
import {
  CouponSchema,
  CreateCouponBody,
  CreateFlashSaleBody,
  FlashSaleSchema,
  OfferIdParams,
  OfferRowSchema,
  OffersMetaSchema,
  OffersQuery,
  UpdateCouponBody,
  UpdateFlashSaleBody,
} from './offers.schemas.js';

const json = (schema: z.ZodType) => ({ content: { 'application/json': { schema } } });
const tags = ['Admin'];
const LIVE = 'Changes work in the shop at once; a cart whose coupon stops working says why. ';

registry.registerPath({
  method: 'get',
  path: '/api/v1/admin/coupons',
  tags,
  summary: 'Coupons & offers list (PDF 19)',
  description:
    'Coupons and flash sales in one list, newest first; `kind` says which (edit with /coupons/{id} or /flash-sales/{id}). ' +
    'Tabs: active, scheduled, expired (ended or fully used); switched-off ones only under all. `meta.tabs` has the numbers.',
  request: { query: OffersQuery },
  responses: {
    200: {
      description: 'One page',
      ...json(
        z.object({
          success: z.literal(true),
          data: z.array(OfferRowSchema),
          meta: OffersMetaSchema,
        }),
      ),
    },
    ...errorResponses(400, 401, 403, 429),
  },
});

const coupon = (
  method: 'post' | 'patch' | 'get',
  path: string,
  summary: string,
  description: string,
  body?: z.ZodType,
) => {
  registry.registerPath({
    method,
    path: `/api/v1/admin${path}`,
    tags,
    summary,
    description,
    request: {
      ...(path.includes('{id}') ? { params: OfferIdParams } : {}),
      ...(body ? { body: json(body) } : {}),
    },
    responses: {
      [method === 'post' ? 201 : 200]: {
        description: 'The coupon',
        ...json(successResponse(CouponSchema)),
      },
      ...errorResponses(400, 401, 403, ...(method === 'post' ? [] : ([404] as const)), 409, 429),
    },
  });
};
coupon(
  'post',
  '/coupons',
  'Create a coupon (PDF 19 "New coupon")',
  LIVE +
    'Code: letters, digits, - and _, stored in capitals; a code used by another coupon → 409. PERCENT 1–90, FIXED in ' +
    'Taka (never more than the order), FREE_DELIVERY needs no amount. One use per phone number for every coupon. Dates ' +
    'are moments: send the start of the first day and the end of the last day in Bangladesh time.',
  CreateCouponBody,
);
coupon(
  'get',
  '/coupons/{id}',
  'A coupon, for the edit form',
  '`locked`: used already, so code and type are fixed.',
);
coupon(
  'patch',
  '/coupons/{id}',
  'Change a coupon',
  LIVE +
    'Send only what changes. Used coupons keep code and type (409); the usage limit cannot go below the uses so far. ' +
    'Switch off with `isActive: false`: coupons are never deleted.',
  UpdateCouponBody,
);

const sale = (
  method: 'post' | 'patch' | 'get',
  path: string,
  summary: string,
  description: string,
  body?: z.ZodType,
) => {
  registry.registerPath({
    method,
    path: `/api/v1/admin${path}`,
    tags,
    summary,
    description,
    request: {
      ...(path.includes('{id}') ? { params: OfferIdParams } : {}),
      ...(body ? { body: json(body) } : {}),
    },
    responses: {
      [method === 'post' ? 201 : 200]: {
        description: 'The flash sale',
        ...json(successResponse(FlashSaleSchema)),
      },
      ...errorResponses(400, 401, 403, ...(method === 'post' ? [] : ([404] as const)), 409, 429),
    },
  });
};
sale(
  'post',
  '/flash-sales',
  'Create a flash sale',
  'Sizes with a sale price below the normal price and the number of units at that price. Two switched-on flash sales ' +
    'cannot overlap → 409 with `details.flashSaleId`. The home page countdown and "sold" bar use these values.',
  CreateFlashSaleBody,
);
sale(
  'get',
  '/flash-sales/{id}',
  'A flash sale, for the edit form',
  '`sold`: units sold at the sale price.',
);
sale(
  'patch',
  '/flash-sales/{id}',
  'Change a flash sale',
  'Send only what changes; `items` is the whole list. Units sold are kept: a size cannot get fewer units than it sold, ' +
    'and a size with sales cannot be removed (409). Switch off with `isActive: false`.',
  UpdateFlashSaleBody,
);
