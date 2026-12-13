import { errorResponses, registry, successResponse } from '../../docs/registry.js';
import { StoreInfoSchema } from './store-info.schemas.js';

registry.registerPath({
  method: 'get',
  path: '/api/v1/store-info',
  tags: ['Content'],
  summary: 'Store info (header, footer, delivery box)',
  description:
    'Everything the site shell needs on every page: the announcement bar and hotline/WhatsApp in the header ' +
    'top bar, the footer (tagline, social links, link columns, contact) and the product page delivery box ' +
    '(PDF 01, 03). Texts in Bangla and English. Links are site paths (/…) or http(s) URLs.',
  responses: {
    200: {
      description: 'Store info',
      content: { 'application/json': { schema: successResponse(StoreInfoSchema) } },
    },
    ...errorResponses(429),
  },
});
