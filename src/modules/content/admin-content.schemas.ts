import { z } from 'zod';

/** Banners & content of the admin (PDF 20, plan.md P8-BE-06 and 07). */

export const HOME_SECTION_KEYS = [
  'HERO',
  'TRUST_STRIP',
  'CATEGORIES',
  'FLASH_SALE',
  'BEST_SELLERS',
  'BRAND_BANNER',
  'COMBO_OFFERS',
  'JUST_FOR_YOU',
  'TESTIMONIALS',
] as const;
export const MAX_SLIDES = 20;

export const SLIDE_STATUSES = ['ACTIVE', 'SCHEDULED', 'ENDED', 'OFF'] as const;
export type SlideStatus = (typeof SLIDE_STATUSES)[number];
export function slideStatus(
  s: { isActive: boolean; startsAt: Date | null; endsAt: Date | null },
  now: Date,
): SlideStatus {
  if (!s.isActive) return 'OFF';
  if (s.endsAt && s.endsAt <= now) return 'ENDED';
  if (s.startsAt && s.startsAt > now) return 'SCHEDULED';
  return 'ACTIVE';
}

const blankToNull = (v: unknown) => (typeof v === 'string' && v.trim() === '' ? null : v);
const text = (max: number) => z.preprocess(blankToNull, z.string().trim().max(max).nullable());
const Moment = z.iso
  .datetime({ offset: true, error: 'Use a date and time, e.g. 2026-12-15T00:00:00+06:00' })
  .transform((v) => new Date(v));
const ImagePath = z
  .string()
  .regex(/^banners\/[\w./-]+\.(jpe?g|png|webp)$/i, 'Upload the picture with folder=banners first')
  .refine((p) => !p.includes('..'), 'Invalid file path')
  .meta({ description: '`path` from POST /uploads/images?folder=banners' });
const Link = z.preprocess(
  blankToNull,
  z
    .string()
    .trim()
    .max(500)
    .regex(
      /^(\/[^\s]*|https:\/\/[^\s]+)$/,
      'Use a shop address like /category/spices, or https://…',
    )
    .nullable(),
);

const SlideFields = z.object({
  headlineBn: z.string().trim().min(1, 'Write the headline').max(200),
  headlineEn: z.string().trim().min(1, 'Write the headline').max(200),
  subtitleBn: text(300),
  subtitleEn: text(300),
  ctaLabelBn: text(60),
  ctaLabelEn: text(60),
  linkUrl: Link.meta({ example: '/category/spices' }),
  desktopImagePath: ImagePath.meta({ description: 'Desktop 1600 × 640' }),
  mobileImagePath: ImagePath.meta({ description: 'Mobile 800 × 800' }),
  startsAt: Moment.nullable().meta({ description: 'null = from now' }),
  endsAt: Moment.nullable().meta({ description: 'null = no end ("Always")' }),
  isActive: z.boolean(),
});
export type SlideInput = z.output<typeof SlideFields>;
export const CreateSlideBody = SlideFields.extend({
  subtitleBn: SlideFields.shape.subtitleBn.default(null),
  subtitleEn: SlideFields.shape.subtitleEn.default(null),
  ctaLabelBn: SlideFields.shape.ctaLabelBn.default(null),
  ctaLabelEn: SlideFields.shape.ctaLabelEn.default(null),
  linkUrl: SlideFields.shape.linkUrl.default(null),
  startsAt: SlideFields.shape.startsAt.default(null),
  endsAt: SlideFields.shape.endsAt.default(null),
  isActive: SlideFields.shape.isActive.default(true),
});
export const UpdateSlideBody = SlideFields.partial().refine((b) => Object.keys(b).length > 0, {
  error: 'Send at least one field',
});
export const SlideIdParams = z.object({ id: z.coerce.number().int().positive() });
export const SlideOrderBody = z.object({
  ids: z
    .array(z.number().int().positive())
    .min(1)
    .max(200)
    .refine((ids) => new Set(ids).size === ids.length, 'A slide is in the list twice')
    .meta({ description: 'Every slide id, in the new order (first = shown first)' }),
});

export const SlideSchema = z
  .object({
    id: z.number().int(),
    headlineBn: z.string(),
    headlineEn: z.string(),
    subtitleBn: z.string().nullable(),
    subtitleEn: z.string().nullable(),
    ctaLabelBn: z.string().nullable(),
    ctaLabelEn: z.string().nullable(),
    linkUrl: z.string().nullable(),
    desktopImagePath: z.string(),
    desktopImageUrl: z.string(),
    mobileImagePath: z.string(),
    mobileImageUrl: z.string(),
    startsAt: z.iso.datetime().nullable(),
    endsAt: z.iso.datetime().nullable(),
    isActive: z.boolean(),
    status: z.enum(SLIDE_STATUSES),
    sortOrder: z.number().int(),
  })
  .meta({ id: 'AdminHeroSlide' });

export const HomeSectionsBody = z.object({
  sections: z
    .array(z.object({ key: z.enum(HOME_SECTION_KEYS), enabled: z.boolean() }))
    .length(HOME_SECTION_KEYS.length, `Send all ${String(HOME_SECTION_KEYS.length)} sections`)
    .refine((s) => new Set(s.map((x) => x.key)).size === s.length, 'A section is in the list twice')
    .meta({ description: 'All sections, in the new order, each with its switch' }),
});
export const HomeSectionSchema = z
  .object({ key: z.enum(HOME_SECTION_KEYS), enabled: z.boolean() })
  .meta({ id: 'AdminHomeSection' });

export const AnnouncementBody = z.object({
  textBn: text(300).meta({ example: 'সারা বাংলাদেশে ক্যাশ অন ডেলিভারি · ঢাকায় ২৪ ঘণ্টায় ডেলিভারি' }),
  textEn: text(300).meta({
    example: 'Cash on delivery all over Bangladesh · 24-hour delivery in Dhaka',
  }),
  isActive: z.boolean().default(true),
});
export const AnnouncementSchema = z
  .object({ textBn: z.string().nullable(), textEn: z.string().nullable(), isActive: z.boolean() })
  .meta({ id: 'AdminAnnouncementBar', description: 'Shown when on and at least one text is set' });
