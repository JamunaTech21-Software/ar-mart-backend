import { z } from 'zod';

import { errorResponses, registry, successResponse } from '../../docs/registry.js';
import { CustomerSchema } from '../auth/auth.schemas.js';
import {
  AddressIdParams,
  AddressSchema,
  ChangePasswordBody,
  CreateAddressBody,
  UpdateAddressBody,
  UpdateProfileBody,
} from './account.schemas.js';

const json = (schema: z.ZodType) => ({ content: { 'application/json': { schema } } });
const SIGNED_IN =
  'Signed-in customers only (login cookies). 401 → call POST /auth/refresh once and retry; still 401 → sign-in page.';

registry.registerPath({
  method: 'get',
  path: '/api/v1/me',
  tags: ['Account'],
  summary: 'The signed-in customer',
  description: `For the header (name) and the account pages (profile card, PDF 09). ${SIGNED_IN}`,
  responses: {
    200: { description: 'The customer', ...json(successResponse(CustomerSchema)) },
    ...errorResponses(401, 429),
  },
});

registry.registerPath({
  method: 'patch',
  path: '/api/v1/me',
  tags: ['Account'],
  summary: 'Update the profile',
  description: `Name and/or email. Email used by another account → 409. \`email: null\` removes it, only when the account has a phone. ${SIGNED_IN}`,
  request: { body: json(UpdateProfileBody) },
  responses: {
    200: { description: 'Updated customer', ...json(successResponse(CustomerSchema)) },
    ...errorResponses(400, 401, 409, 429),
  },
});

registry.registerPath({
  method: 'post',
  path: '/api/v1/me/password',
  tags: ['Account'],
  summary: 'Set or change the password',
  description:
    'Needs an email on the account (the password is used with it). If a password exists, `currentPassword` must be right ' +
    `(else 400 \`INVALID_CREDENTIALS\`). Other devices are signed out; this one gets new cookies. ${SIGNED_IN}`,
  request: { body: json(ChangePasswordBody) },
  responses: {
    200: { description: 'Updated customer', ...json(successResponse(CustomerSchema)) },
    ...errorResponses(400, 401, 429),
  },
});

const addressNote =
  'Division → district → thana must belong together (else 400 with the field). At most 10 addresses (409). ' +
  SIGNED_IN;

registry.registerPath({
  method: 'get',
  path: '/api/v1/me/addresses',
  tags: ['Account'],
  summary: 'Saved addresses',
  description: `PDF 09 "Saved addresses": default first, then newest. ${SIGNED_IN}`,
  responses: {
    200: { description: 'Addresses', ...json(successResponse(z.array(AddressSchema))) },
    ...errorResponses(401, 429),
  },
});

registry.registerPath({
  method: 'post',
  path: '/api/v1/me/addresses',
  tags: ['Account'],
  summary: 'Add an address',
  description: `The first address is always the default; \`isDefault: true\` moves the default to the new one. ${addressNote}`,
  request: { body: json(CreateAddressBody) },
  responses: {
    201: { description: 'The new address', ...json(successResponse(AddressSchema)) },
    ...errorResponses(400, 401, 409, 429),
  },
});

registry.registerPath({
  method: 'patch',
  path: '/api/v1/me/addresses/{id}',
  tags: ['Account'],
  summary: 'Edit an address',
  description: `Send only the fields that change (the pencil icon on PDF 09). Not yours or unknown → 404. ${addressNote}`,
  request: { params: AddressIdParams, body: json(UpdateAddressBody) },
  responses: {
    200: { description: 'The address', ...json(successResponse(AddressSchema)) },
    ...errorResponses(400, 401, 404, 429),
  },
});

registry.registerPath({
  method: 'post',
  path: '/api/v1/me/addresses/{id}/default',
  tags: ['Account'],
  summary: 'Make it the default',
  description: `The radio button on PDF 09. ${SIGNED_IN}`,
  request: { params: AddressIdParams },
  responses: {
    200: { description: 'The address', ...json(successResponse(AddressSchema)) },
    ...errorResponses(400, 401, 404, 429),
  },
});

registry.registerPath({
  method: 'delete',
  path: '/api/v1/me/addresses/{id}',
  tags: ['Account'],
  summary: 'Delete an address',
  description: `Deleting the default makes the newest remaining address the default. ${SIGNED_IN}`,
  request: { params: AddressIdParams },
  responses: { 204: { description: 'Deleted' }, ...errorResponses(400, 401, 404, 429) },
});
