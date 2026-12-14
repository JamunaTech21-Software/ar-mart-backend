import { errorResponses, registry, successResponse } from '../../docs/registry.js';
import { SitemapSchema } from './seo.schemas.js';

registry.registerPath({
  method: 'get',
  path: '/api/v1/seo/sitemap',
  tags: ['Content'],
  summary: 'Sitemap data',
  description:
    'Slugs and last-change dates of every public product (published) and category, for the Next.js ' +
    '`sitemap.xml`. Static pages (home, offers, …) are added by the frontend. Cached for 10 minutes.',
  responses: {
    200: {
      description: 'Sitemap entries',
      content: { 'application/json': { schema: successResponse(SitemapSchema) } },
    },
    ...errorResponses(429),
  },
});
