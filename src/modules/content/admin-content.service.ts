import type { z } from 'zod';

import type { HeroSlide, PrismaClient } from '../../generated/prisma/client.js';
import { conflict, type FieldIssue, notFound, validationError } from '../../lib/http/errors.js';
import { logger } from '../../lib/logger.js';
import { fileExists, publicUrlFor } from '../uploads/storage.service.js';
import {
  type AnnouncementBody,
  type AnnouncementSchema,
  type CreateSlideBody,
  type HomeSectionSchema,
  type HomeSectionsBody,
  MAX_SLIDES,
  type SlideInput,
  type SlideSchema,
  slideStatus,
  type UpdateSlideBody,
} from './admin-content.schemas.js';

/** Banners & content (PDF 20). The home page and the header read the same rows on every request. */
type Db = PrismaClient;

const toSlide = (s: HeroSlide, now = new Date()): z.infer<typeof SlideSchema> => ({
  id: s.id,
  headlineBn: s.headlineBn,
  headlineEn: s.headlineEn,
  subtitleBn: s.subtitleBn,
  subtitleEn: s.subtitleEn,
  ctaLabelBn: s.ctaLabelBn,
  ctaLabelEn: s.ctaLabelEn,
  linkUrl: s.linkUrl,
  desktopImagePath: s.desktopImagePath,
  desktopImageUrl: publicUrlFor(s.desktopImagePath),
  mobileImagePath: s.mobileImagePath,
  mobileImageUrl: publicUrlFor(s.mobileImagePath),
  startsAt: s.startsAt?.toISOString() ?? null,
  endsAt: s.endsAt?.toISOString() ?? null,
  isActive: s.isActive,
  status: slideStatus(s, now),
  sortOrder: s.sortOrder,
});

const ORDER = [{ sortOrder: 'asc' }, { id: 'asc' }] as const;

/** GET /admin/hero-slides — every slide, in the order of the home page. */
export async function listSlides(db: Db) {
  const now = new Date();
  return (await db.heroSlide.findMany({ orderBy: [...ORDER] })).map((s) => toSlide(s, now));
}

async function checkSlide(s: SlideInput, saved: HeroSlide | null) {
  const found: FieldIssue[] = [];
  if (s.startsAt && s.endsAt && s.endsAt <= s.startsAt)
    found.push({ location: 'body', path: 'endsAt', message: 'The end is before the start' });
  for (const key of ['desktopImagePath', 'mobileImagePath'] as const) {
    if (s[key] !== saved?.[key] && !(await fileExists(s[key])))
      found.push({ location: 'body', path: key, message: 'This picture was not uploaded' });
  }
  if (found.length) throw validationError(found);
}

const slideData = (s: SlideInput) => ({
  headlineBn: s.headlineBn,
  headlineEn: s.headlineEn,
  subtitleBn: s.subtitleBn,
  subtitleEn: s.subtitleEn,
  ctaLabelBn: s.ctaLabelBn,
  ctaLabelEn: s.ctaLabelEn,
  linkUrl: s.linkUrl,
  desktopImagePath: s.desktopImagePath,
  mobileImagePath: s.mobileImagePath,
  startsAt: s.startsAt,
  endsAt: s.endsAt,
  isActive: s.isActive,
});

/** POST /admin/hero-slides — added at the end. */
export async function createSlide(db: Db, staffId: number, body: z.output<typeof CreateSlideBody>) {
  await checkSlide(body, null);
  if ((await db.heroSlide.count()) >= MAX_SLIDES)
    throw conflict(`At most ${String(MAX_SLIDES)} slides. Switch one off and change it instead`);
  const last = await db.heroSlide.aggregate({ _max: { sortOrder: true } });
  const s = await db.heroSlide.create({
    data: { ...slideData(body), sortOrder: (last._max.sortOrder ?? 0) + 1 },
  });
  logger.info({ slideId: s.id, byStaffId: staffId }, 'Hero slide added');
  return toSlide(s);
}

/** PATCH /admin/hero-slides/:id — only what is sent changes. */
export async function updateSlide(
  db: Db,
  staffId: number,
  id: number,
  body: z.output<typeof UpdateSlideBody>,
) {
  const saved = await db.heroSlide.findUnique({ where: { id } });
  if (!saved) throw notFound('Slide not found');
  const sent = Object.fromEntries(Object.entries(body).filter(([, v]) => v !== undefined));
  const merged = { ...saved, ...sent } as SlideInput;
  await checkSlide(merged, saved);
  const s = await db.heroSlide.update({ where: { id }, data: slideData(merged) });
  logger.info({ slideId: id, byStaffId: staffId }, 'Hero slide changed');
  return toSlide(s);
}

/** PUT /admin/hero-slides/order — the whole new order, in one transaction. */
export async function orderSlides(db: Db, staffId: number, ids: number[]) {
  const saved = await db.heroSlide.findMany({ select: { id: true } });
  const known = new Set(saved.map((s) => s.id));
  if (ids.length !== known.size || ids.some((id) => !known.has(id))) {
    throw conflict('The slides were changed meanwhile. Load the page again', {
      ids: [...known],
    });
  }
  // Rows are written in id order, whatever the new order is: two reorders at the same moment then
  // wait for each other instead of locking each other out (deadlock).
  const position = new Map(ids.map((id, index) => [id, index + 1]));
  await db.$transaction(
    [...ids]
      .sort((x, y) => x - y)
      .map((id) =>
        db.heroSlide.update({ where: { id }, data: { sortOrder: position.get(id) ?? 0 } }),
      ),
  );
  logger.info({ byStaffId: staffId }, 'Hero slides reordered');
  return listSlides(db);
}

/** GET /admin/home-sections */
export async function listSections(db: Db): Promise<z.infer<typeof HomeSectionSchema>[]> {
  return db.homeSection.findMany({
    orderBy: [{ sortOrder: 'asc' }, { key: 'asc' }],
    select: { key: true, enabled: true },
  });
}

/** PUT /admin/home-sections — order and switches of all sections together. */
export async function saveSections(
  db: Db,
  staffId: number,
  body: z.output<typeof HomeSectionsBody>,
) {
  // Written in key order, for the same reason as orderSlides.
  const sections = body.sections.map((s, index) => ({ ...s, index }));
  sections.sort((x, y) => x.key.localeCompare(y.key));
  await db.$transaction(
    sections.map(({ index, ...s }) =>
      db.homeSection.upsert({
        where: { key: s.key },
        create: { key: s.key, enabled: s.enabled, sortOrder: index + 1 },
        update: { enabled: s.enabled, sortOrder: index + 1 },
      }),
    ),
  );
  logger.info({ byStaffId: staffId }, 'Home sections changed');
  return listSections(db);
}

/** GET /admin/announcement-bar */
export async function getAnnouncement(db: Db): Promise<z.infer<typeof AnnouncementSchema>> {
  const bar = await db.announcementBar.findUnique({ where: { id: 1 } });
  return {
    textBn: bar?.textBn ?? null,
    textEn: bar?.textEn ?? null,
    isActive: bar?.isActive ?? false,
  };
}

/** PUT /admin/announcement-bar — "Update" on PDF 20. Empty texts hide the bar. */
export async function saveAnnouncement(
  db: Db,
  staffId: number,
  body: z.output<typeof AnnouncementBody>,
) {
  const data = { textBn: body.textBn, textEn: body.textEn, isActive: body.isActive };
  await db.announcementBar.upsert({ where: { id: 1 }, create: { id: 1, ...data }, update: data });
  logger.info({ byStaffId: staffId }, 'Announcement bar changed');
  return getAnnouncement(db);
}
