import { z } from 'zod';

import { errorResponses, registry, successResponse } from '../../docs/registry.js';
import { ProductSummarySchema } from '../catalog/product-summary.js';
import {
  AddItemBody,
  CartSchema,
  CouponBody,
  ItemIdParams,
  UpdateItemBody,
} from './cart.schemas.js';

const WHO =
  'Guests and customers. A guest cart is kept by the `am_cart` cookie (30 days) and is added into the ' +
  "customer's cart on sign-in. An expired login → 401: refresh once and retry (never treated as a guest).";
const cart = {
  description: 'The whole cart',
  content: { 'application/json': { schema: successResponse(CartSchema) } },
};
const body = (schema: z.ZodType) => ({ content: { 'application/json': { schema } } });

registry.registerPath({
  method: 'get',
  path: '/api/v1/cart',
  tags: ['Cart'],
  summary: 'The cart',
  description: `Header badge (itemCount) and total, the drawer (PDF 31) and the cart page (PDF 04). ${WHO}`,
  responses: { 200: cart, ...errorResponses(401, 429) },
});
registry.registerPath({
  method: 'post',
  path: '/api/v1/cart/items',
  tags: ['Cart'],
  summary: 'Add to cart',
  description:
    'Adds to the line if the variant is already in the cart. More than can be bought → 409 `OUT_OF_STOCK` with ' +
    '`details.available` (how many more can be added) and `details.maxQuantity`. Unknown or unpublished → 404. ' +
    `50 different items at most (409 \`CART_FULL\`). ${WHO}`,
  request: { body: body(AddItemBody) },
  responses: { 200: cart, ...errorResponses(400, 401, 404, 409, 429) },
});
registry.registerPath({
  method: 'patch',
  path: '/api/v1/cart/items/{id}',
  tags: ['Cart'],
  summary: 'Change a quantity',
  description: `Quantity 1–99, at most the line's maxQuantity (else 409 \`OUT_OF_STOCK\`). Not in your cart → 404. ${WHO}`,
  request: { params: ItemIdParams, body: body(UpdateItemBody) },
  responses: { 200: cart, ...errorResponses(400, 401, 404, 409, 429) },
});
registry.registerPath({
  method: 'delete',
  path: '/api/v1/cart/items/{id}',
  tags: ['Cart'],
  summary: 'Remove a line',
  description: `Safe to repeat. ${WHO}`,
  request: { params: ItemIdParams },
  responses: { 200: cart, ...errorResponses(400, 401, 429) },
});
registry.registerPath({
  method: 'delete',
  path: '/api/v1/cart',
  tags: ['Cart'],
  summary: 'Clear the cart',
  description: `"Clear all" on PDF 04. ${WHO}`,
  responses: { 200: cart, ...errorResponses(401, 429) },
});
registry.registerPath({
  method: 'get',
  path: '/api/v1/cart/suggestions',
  tags: ['Cart'],
  summary: 'You may also like',
  description: `Up to 8 product cards from the cart's categories (not already in it), then best sellers. ${WHO}`,
  responses: {
    200: {
      description: 'Product cards',
      content: { 'application/json': { schema: successResponse(z.array(ProductSummarySchema)) } },
    },
    ...errorResponses(401, 429),
  },
});

registry.registerPath({
  method: 'post',
  path: '/api/v1/cart/coupon',
  tags: ['Cart'],
  summary: 'Apply a coupon',
  description:
    'Case-insensitive; replaces an applied coupon (one per order). 400 `COUPON_INVALID` with the message to show (PDF 32): ' +
    '"This coupon code is not valid or has expired", "Add ৳80 more to use this code", "This code does not apply to the items in ' +
    'your cart", "You have already used this coupon code" (one use per phone: checked now for signed-in customers, at checkout ' +
    `for everyone). 20 tries per 15 minutes. ${WHO}`,
  request: { body: body(CouponBody) },
  responses: { 200: cart, ...errorResponses(400, 401, 429) },
});
registry.registerPath({
  method: 'delete',
  path: '/api/v1/cart/coupon',
  tags: ['Cart'],
  summary: 'Remove the coupon',
  description: `Safe to repeat. ${WHO}`,
  responses: { 200: cart, ...errorResponses(401, 429) },
});
