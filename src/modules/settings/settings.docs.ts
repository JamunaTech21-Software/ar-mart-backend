import { z } from 'zod';

import { errorResponses, registry, successResponse } from '../../docs/registry.js';
import {
  AdminZoneSchema,
  CreateZoneBody,
  DeliveryPaymentsBody,
  DeliveryPaymentsSchema,
  StoreDetailsBody,
  StoreDetailsSchema,
  UpdateZoneBody,
  ZoneIdParams,
  ZoneSavedSchema,
} from './settings.schemas.js';

const json = (schema: z.ZodType) => ({ content: { 'application/json': { schema } } });
const OWNER = 'Owner only (store manager → 403). ';
const LIVE = 'The shop uses it on the next request. ';

function route(
  method: 'get' | 'post' | 'patch' | 'put',
  path: string,
  summary: string,
  description: string,
  answer: z.ZodType,
  extra: { body?: z.ZodType; params?: z.ZodObject; errors?: (400 | 404 | 409)[] } = {},
) {
  registry.registerPath({
    method,
    path: `/api/v1/admin${path}`,
    tags: ['Admin'],
    summary,
    description: OWNER + description,
    request: {
      ...(extra.params ? { params: extra.params } : {}),
      ...(extra.body ? { body: json(extra.body) } : {}),
    },
    responses: {
      [method === 'post' ? 201 : 200]: { description: 'OK', ...json(successResponse(answer)) },
      ...errorResponses(401, 403, 429, ...(extra.errors ?? [])),
    },
  });
}

route(
  'get',
  '/delivery-zones',
  'Delivery zones (PDF 21)',
  'All zones in checkout order, with their districts and thanas. Money in Taka.',
  z.array(AdminZoneSchema),
);
route(
  'post',
  '/delivery-zones',
  'Add a zone',
  LIVE +
    'A district or thana belongs to one zone: listing one that is in another zone moves it here (`moved`). A thana wins over its district; places in no zone use the default zone. At most 20 zones.',
  ZoneSavedSchema,
  { body: CreateZoneBody, errors: [400, 409] },
);
route(
  'patch',
  '/delivery-zones/{id}',
  'Change a zone (pencil)',
  LIVE +
    'Send only what changes. `districtIds` / `thanaIds`, when sent, become the whole list of that kind. Zones are switched off, not deleted; the default zone stays on. Saved orders keep their charge.',
  ZoneSavedSchema,
  { params: ZoneIdParams, body: UpdateZoneBody, errors: [400, 404, 409] },
);
route(
  'get',
  '/settings/delivery-payments',
  'Free delivery, minimum order and payment methods (PDF 21)',
  '`ready` says whether the server can take the method; payment keys are never shown.',
  DeliveryPaymentsSchema,
);
route(
  'put',
  '/settings/delivery-payments',
  'Save delivery and payment settings ("Save changes")',
  LIVE +
    'All 4 methods in the order to show. A method that is not `ready` cannot be switched on (400 at `methods.N.isEnabled`); at least one ready method stays on.',
  DeliveryPaymentsSchema,
  { body: DeliveryPaymentsBody, errors: [400] },
);
route(
  'get',
  '/settings/store',
  'Store details (Store tab)',
  'Tagline, hotline, WhatsApp, email, address and social links.',
  StoreDetailsSchema,
);
route(
  'put',
  '/settings/store',
  'Save store details',
  LIVE +
    'Header, footer, contact page, invoices and order SMS use them. Empty fields are saved as null and hidden in the shop.',
  StoreDetailsSchema,
  { body: StoreDetailsBody, errors: [400] },
);
