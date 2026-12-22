import { Router } from 'express';

import { sendCreated, sendOk } from '../../lib/http/response.js';
import { parseRequest } from '../../lib/http/validate.js';
import { prisma } from '../../lib/prisma.js';
import { requirePermission, staffOf } from '../admin/admin.middleware.js';
import {
  AnnouncementBody,
  CreateSlideBody,
  HomeSectionsBody,
  SlideIdParams,
  SlideOrderBody,
  UpdateSlideBody,
} from './admin-content.schemas.js';
import {
  createSlide,
  getAnnouncement,
  listSections,
  listSlides,
  orderSlides,
  saveAnnouncement,
  saveSections,
  updateSlide,
} from './admin-content.service.js';

/** Banners & content (PDF 20). Mounted under /admin after requireStaff. */
export const adminContentRouter = Router();
adminContentRouter.use('/hero-slides', requirePermission('banners'));
adminContentRouter.use('/home-sections', requirePermission('content'));
adminContentRouter.use('/announcement-bar', requirePermission('content'));

adminContentRouter.get('/hero-slides', async (_req, res) => {
  sendOk(res, await listSlides(prisma));
});

adminContentRouter.post('/hero-slides', async (req, res) => {
  const { body } = parseRequest(req, { body: CreateSlideBody });
  sendCreated(res, await createSlide(prisma, staffOf(req).admin.id, body));
});

/** Before /:id, so "order" is not read as an id. */
adminContentRouter.put('/hero-slides/order', async (req, res) => {
  const { body } = parseRequest(req, { body: SlideOrderBody });
  sendOk(res, await orderSlides(prisma, staffOf(req).admin.id, body.ids));
});

adminContentRouter.patch('/hero-slides/:id', async (req, res) => {
  const { params, body } = parseRequest(req, { params: SlideIdParams, body: UpdateSlideBody });
  sendOk(res, await updateSlide(prisma, staffOf(req).admin.id, params.id, body));
});

adminContentRouter.get('/home-sections', async (_req, res) => {
  sendOk(res, await listSections(prisma));
});

adminContentRouter.put('/home-sections', async (req, res) => {
  const { body } = parseRequest(req, { body: HomeSectionsBody });
  sendOk(res, await saveSections(prisma, staffOf(req).admin.id, body));
});

adminContentRouter.get('/announcement-bar', async (_req, res) => {
  sendOk(res, await getAnnouncement(prisma));
});

adminContentRouter.put('/announcement-bar', async (req, res) => {
  const { body } = parseRequest(req, { body: AnnouncementBody });
  sendOk(res, await saveAnnouncement(prisma, staffOf(req).admin.id, body));
});
