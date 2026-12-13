import { z } from 'zod';

/**
 * Shapes of the JSON columns in StoreInfo and HomeSection.settings (prisma/schema.prisma).
 * MySQL stores any JSON, so every write (seed, admin) must go through these schemas,
 * and reads use them too, so a bad row can never break the storefront.
 */

const text = (max: number) => z.string().trim().min(1).max(max);

/** A site path ("/category/spices") or a full http(s) URL. Blocks javascript: and similar. */
export const LinkSchema = z
  .string()
  .trim()
  .max(500)
  .refine((v) => /^\/(?!\/)/.test(v) || /^https?:\/\//i.test(v), {
    error: 'must be a site path starting with / or an http(s) URL',
  });

/** A path returned by POST /api/v1/uploads/images (relative to UPLOAD_DIR). */
export const UploadPathSchema = z
  .string()
  .regex(/^(products|categories|banners|content)\/[\w./-]+\.(jpg|png|webp)$/, {
    error: 'must be an uploaded image path',
  })
  .refine((v) => !v.split('/').includes('..'), { error: 'must be an uploaded image path' });

// ── StoreInfo ────────────────────────────────────────────────────────────────

export const SOCIAL_PLATFORMS = [
  'facebook',
  'instagram',
  'youtube',
  'linkedin',
  'tiktok',
  'whatsapp',
] as const;

export const SocialLinksSchema = z
  .array(z.object({ platform: z.enum(SOCIAL_PLATFORMS), url: z.url({ protocol: /^https?$/ }) }))
  .max(10);

export const FooterColumnsSchema = z
  .array(
    z.object({
      titleBn: text(60),
      titleEn: text(60),
      links: z.array(z.object({ labelBn: text(80), labelEn: text(80), href: LinkSchema })).max(12),
    }),
  )
  .max(6);

/** Icons the frontend knows for the delivery box and trust strip. */
export const INFO_ICONS = [
  'truck',
  'map-pin',
  'return',
  'shield',
  'leaf',
  'flask-off',
  'lock',
  'bolt',
] as const;

/** Product page delivery box (PDF 03): 4 items in the design. */
export const DeliveryHighlightsSchema = z
  .array(
    z.object({
      icon: z.enum(INFO_ICONS),
      titleBn: text(80),
      titleEn: text(80),
      textBn: text(120),
      textEn: text(120),
    }),
  )
  .max(6);

// ── HomeSection.settings ──────────────────────────────────────────────────────

/** HERO: the promo tiles beside the slider (2 in PDF 01). */
export const HeroSettingsSchema = z.object({
  promoTiles: z
    .array(
      z.object({
        imagePath: UploadPathSchema,
        linkUrl: LinkSchema,
        altBn: text(120),
        altEn: text(120),
      }),
    )
    .max(4),
});

/** TRUST_STRIP: the badges under the hero (4 in PDF 01). */
export const TrustStripSettingsSchema = z.object({
  badges: z
    .array(
      z.object({
        icon: z.enum(INFO_ICONS),
        titleBn: text(60),
        titleEn: text(60),
        textBn: text(100),
        textEn: text(100),
      }),
    )
    .max(6),
});

/** BRAND_BANNER: the wide banner between best sellers and combos (PDF 01). */
export const BrandBannerSettingsSchema = z.object({
  banner: z.object({
    headlineBn: text(150),
    headlineEn: text(150),
    textBn: text(200).optional(),
    textEn: text(200).optional(),
    ctaLabelBn: text(40),
    ctaLabelEn: text(40),
    linkUrl: LinkSchema,
    imagePaths: z.array(UploadPathSchema).max(6),
  }),
});

/** Icons for categories without an image (PDF 01 category tiles). Category.icon uses these. */
export const CATEGORY_ICONS = [
  'wheat',
  'droplet',
  'honey-jar',
  'date',
  'seed',
  'pickle-jar',
  'tea-cup',
  'gift',
  'badge-check',
  'tag',
  'pepper',
] as const;

/**
 * CATEGORIES: the home page tiles, in order (12 in PDF 01). A tile is a category (name, image or
 * icon and product count come from the category; sub-categories allowed) or a plain link such as
 * the Offer zone (/offers), which is a filtered product list, not a category.
 */
export const CategoriesSettingsSchema = z.object({
  tiles: z
    .array(
      z.union([
        z.object({ categorySlug: z.string().min(1).max(140) }),
        z.object({
          labelBn: text(60),
          labelEn: text(60),
          icon: z.enum(CATEGORY_ICONS),
          linkUrl: LinkSchema,
        }),
      ]),
    )
    .max(24),
});

/** Settings schema per section key; sections not listed have no settings. */
export const HomeSectionSettingsSchemas = {
  HERO: HeroSettingsSchema,
  CATEGORIES: CategoriesSettingsSchema,
  TRUST_STRIP: TrustStripSettingsSchema,
  BRAND_BANNER: BrandBannerSettingsSchema,
} as const;
