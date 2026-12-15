import { z } from 'zod';

import { errorResponses, registry, successResponse } from '../../docs/registry.js';
import {
  DistrictsQuerySchema,
  PlaceSchema,
  ThanaSchema,
  ThanasQuerySchema,
} from './locations.schemas.js';

const list = (schema: z.ZodType, description: string) => ({
  description,
  content: { 'application/json': { schema: successResponse(z.array(schema)) } },
});
const NOTE = 'For the address form (division → district → thana dropdowns). Cached for a day.';

registry.registerPath({
  method: 'get',
  path: '/api/v1/locations/divisions',
  tags: ['Locations'],
  summary: 'Divisions',
  description: `The 8 divisions of Bangladesh, A–Z. ${NOTE}`,
  responses: { 200: list(PlaceSchema, 'Divisions'), ...errorResponses(429) },
});
registry.registerPath({
  method: 'get',
  path: '/api/v1/locations/districts',
  tags: ['Locations'],
  summary: 'Districts',
  description: `Districts of a division, A–Z (all 64 without \`division\`). Unknown division → 404. ${NOTE}`,
  request: { query: DistrictsQuerySchema },
  responses: { 200: list(PlaceSchema, 'Districts'), ...errorResponses(400, 404, 429) },
});
registry.registerPath({
  method: 'get',
  path: '/api/v1/locations/thanas',
  tags: ['Locations'],
  summary: 'Thanas / upazilas',
  description:
    'Thanas of a district: city areas first (Dhaka: Dhanmondi, Gulshan, Mirpur …), then upazilas, A–Z. ' +
    `Unknown district → 404. ${NOTE}`,
  request: { query: ThanasQuerySchema },
  responses: { 200: list(ThanaSchema, 'Thanas'), ...errorResponses(400, 404, 429) },
});
