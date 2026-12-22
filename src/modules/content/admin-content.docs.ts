import { z } from 'zod';

import { errorResponses, registry, successResponse } from '../../docs/registry.js';
import {
  AnnouncementBody,
  AnnouncementSchema,
  CreateSlideBody,
  HomeSectionSchema,
  HomeSectionsBody,
  SlideIdParams,
  SlideOrderBody,
  SlideSchema,
  UpdateSlideBody,
} from './admin-content.schemas.js';

const json = (schema: z.ZodType) => ({ content: { 'application/json': { schema } } });
const LIVE = 'The shop reads it on the next request (GET /home, GET /store-info). ';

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
    description,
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

const Slides = z.array(SlideSchema);
route(
  'get',
  '/hero-slides',
  'Hero slides (PDF 20)',
  'All slides in home page order, with `status`: ACTIVE, SCHEDULED, ENDED or OFF.',
  Slides,
);
route(
  'post',
  '/hero-slides',
  'Add a slide',
  LIVE +
    'Upload both pictures first with POST /uploads/images?folder=banners (desktop 1600 × 640, mobile 800 × 800) and send ' +
    'their `path`. Link: a shop address (/category/spices) or https://…. Added at the end. At most 20 slides.',
  SlideSchema,
  { body: CreateSlideBody, errors: [400, 409] },
);
route(
  'put',
  '/hero-slides/order',
  'Reorder slides (drag handles)',
  LIVE +
    'Every slide id in the new order. A list that no longer matches the slides → 409: load them again.',
  Slides,
  { body: SlideOrderBody, errors: [400, 409] },
);
route(
  'patch',
  '/hero-slides/{id}',
  'Change a slide',
  LIVE + 'Send only what changes. Switch off with `isActive: false`.',
  SlideSchema,
  { params: SlideIdParams, body: UpdateSlideBody, errors: [400, 404] },
);
route(
  'get',
  '/home-sections',
  'Homepage sections (PDF 20)',
  'All 9 sections in home page order, with the switch.',
  z.array(HomeSectionSchema),
);
route(
  'put',
  '/home-sections',
  'Save order and switches of the sections',
  LIVE + 'All 9 sections in the new order. A section that is off is left out of GET /home.',
  z.array(HomeSectionSchema),
  { body: HomeSectionsBody, errors: [400] },
);
route(
  'get',
  '/announcement-bar',
  'Announcement bar (PDF 20)',
  'Bangla and English text and the switch.',
  AnnouncementSchema,
);
route(
  'put',
  '/announcement-bar',
  'Save the announcement bar ("Update")',
  LIVE +
    'Empty texts or `isActive: false` hide the bar (GET /store-info gives `announcement: null`).',
  AnnouncementSchema,
  { body: AnnouncementBody, errors: [400] },
);
