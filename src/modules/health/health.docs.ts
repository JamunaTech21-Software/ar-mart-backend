import { errorResponses, registry, successResponse } from '../../docs/registry.js';
import { HealthSchema } from './health.schemas.js';

registry.registerPath({
  method: 'get',
  path: '/api/v1/health',
  tags: ['System'],
  summary: 'Health check',
  description:
    'Reports whether the API and its MySQL database are working. Not logged; not meant for shoppers.',
  responses: {
    200: {
      description: 'API and database are up',
      content: { 'application/json': { schema: successResponse(HealthSchema) } },
    },
    ...errorResponses(429, 503),
  },
});
