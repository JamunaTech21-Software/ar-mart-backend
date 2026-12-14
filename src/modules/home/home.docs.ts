import {
  errorResponses,
  paginatedResponse,
  registry,
  successResponse,
} from '../../docs/registry.js';
import { ProductSummarySchema } from '../catalog/product-summary.js';
import { HomeSchema, JustForYouQuerySchema } from './home.schemas.js';

registry.registerPath({
  method: 'get',
  path: '/api/v1/home',
  tags: ['Content'],
  summary: 'Home page',
  description:
    'The home page (PDF 01, 10) as a list of sections: only the sections the admin switched on (PDF 20), in the ' +
    'admin’s order — render them in the order received. Sections with nothing to show are left out. Each section ' +
    'has a `key` (HERO, TRUST_STRIP, CATEGORIES, FLASH_SALE, BEST_SELLERS, BRAND_BANNER, COMBO_OFFERS, ' +
    'JUST_FOR_YOU, TESTIMONIALS) and its content. Products use the ProductSummary shape (product card, PDF 27). ' +
    'Prices are in Taka. The announcement bar is in GET /api/v1/store-info.',
  responses: {
    200: {
      description: 'Home page sections',
      content: { 'application/json': { schema: successResponse(HomeSchema) } },
    },
    ...errorResponses(429),
  },
});

registry.registerPath({
  method: 'get',
  path: '/api/v1/home/just-for-you',
  tags: ['Content'],
  summary: '"Just for you" — load more',
  description:
    'Pages of the "Just for you" section: products marked "Show on homepage", newest first. GET /home returns ' +
    'page 1 (8 products); call this with page=2, 3, … for "load more" while page < meta.totalPages.',
  request: { query: JustForYouQuerySchema },
  responses: {
    200: {
      description: 'A page of products',
      content: { 'application/json': { schema: paginatedResponse(ProductSummarySchema) } },
    },
    ...errorResponses(400, 429),
  },
});
