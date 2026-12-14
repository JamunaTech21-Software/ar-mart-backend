import { z } from 'zod';

import { ProductSummarySchema } from '../catalog/product-summary.js';
import { CATEGORY_ICONS, INFO_ICONS } from '../content/content.schemas.js';

export const HeroSlideSchema = z
  .object({
    id: z.number().int(),
    headlineBn: z.string(),
    headlineEn: z.string(),
    subtitleBn: z.string().nullable(),
    subtitleEn: z.string().nullable(),
    ctaLabelBn: z.string().nullable(),
    ctaLabelEn: z.string().nullable(),
    linkUrl: z.string().nullable().meta({ example: '/category/spices' }),
    desktopImageUrl: z.url().meta({ description: '1600 × 640' }),
    mobileImageUrl: z.url().meta({ description: '800 × 800' }),
  })
  .meta({ id: 'HeroSlide' });

const PromoTileSchema = z.object({
  imageUrl: z.url(),
  linkUrl: z.string(),
  altBn: z.string(),
  altEn: z.string(),
});

const TrustBadgeSchema = z.object({
  icon: z.enum(INFO_ICONS),
  titleBn: z.string(),
  titleEn: z.string(),
  textBn: z.string(),
  textEn: z.string(),
});

export const CategoryTileSchema = z
  .object({
    type: z
      .enum(['category', 'link'])
      .meta({ description: '"link" tiles (e.g. Offer zone) are not categories' }),
    slug: z.string().nullable().meta({ example: 'spices' }),
    nameBn: z.string(),
    nameEn: z.string(),
    imageUrl: z.url().nullable(),
    icon: z.enum(CATEGORY_ICONS).or(z.string()).nullable(),
    productCount: z.number().int().nullable().meta({ description: 'null for link tiles' }),
    linkUrl: z.string().meta({ example: '/category/spices' }),
  })
  .meta({ id: 'CategoryTile' });

export const FlashSaleItemSchema = z
  .object({
    product: ProductSummarySchema.meta({
      description: 'variant = the variant on sale; prices are the normal prices',
    }),
    salePrice: z.number().meta({ description: 'Taka', example: 165 }),
    regularPrice: z.number().meta({ description: 'Taka, shown struck through', example: 180 }),
    discountPercent: z.number().int().nullable().meta({ example: 8 }),
    soldCount: z.number().int().meta({ example: 78 }),
    quantityLimit: z.number().int().meta({ example: 120 }),
    soldPercent: z.number().int().meta({ description: 'For the "x% sold" bar', example: 65 }),
  })
  .meta({ id: 'FlashSaleItem' });

export const TestimonialSchema = z
  .object({
    id: z.number().int(),
    quoteBn: z.string(),
    quoteEn: z.string().nullable(),
    authorName: z.string(),
    locationBn: z.string().nullable(),
    locationEn: z.string().nullable(),
    rating: z.number().int().min(1).max(5),
  })
  .meta({ id: 'Testimonial' });

/** One entry per enabled section, in the admin's order (PDF 20). Sections without content are left out. */
export const HomeSectionSchema = z
  .discriminatedUnion('key', [
    z.object({
      key: z.literal('HERO'),
      slides: z.array(HeroSlideSchema),
      promoTiles: z.array(PromoTileSchema),
    }),
    z.object({ key: z.literal('TRUST_STRIP'), badges: z.array(TrustBadgeSchema) }),
    z.object({ key: z.literal('CATEGORIES'), tiles: z.array(CategoryTileSchema) }),
    z.object({
      key: z.literal('FLASH_SALE'),
      flashSale: z.object({
        id: z.number().int(),
        titleBn: z.string().nullable(),
        titleEn: z.string().nullable(),
        endsAt: z.iso.datetime().meta({ description: 'For the countdown (UTC)' }),
        items: z.array(FlashSaleItemSchema),
      }),
    }),
    z.object({ key: z.literal('BEST_SELLERS'), products: z.array(ProductSummarySchema) }),
    z.object({
      key: z.literal('BRAND_BANNER'),
      banner: z.object({
        headlineBn: z.string(),
        headlineEn: z.string(),
        textBn: z.string().nullable(),
        textEn: z.string().nullable(),
        ctaLabelBn: z.string(),
        ctaLabelEn: z.string(),
        linkUrl: z.string(),
        imageUrls: z.array(z.url()),
      }),
    }),
    z.object({ key: z.literal('COMBO_OFFERS'), products: z.array(ProductSummarySchema) }),
    z.object({
      key: z.literal('JUST_FOR_YOU'),
      products: z.array(ProductSummarySchema),
      hasMore: z
        .boolean()
        .meta({ description: 'Show "load more"; next pages from GET /home/just-for-you' }),
    }),
    z.object({ key: z.literal('TESTIMONIALS'), testimonials: z.array(TestimonialSchema) }),
  ])
  .meta({ id: 'HomeSection' });

export type HomeSection = z.infer<typeof HomeSectionSchema>;

export const HomeSchema = z
  .object({
    serverTime: z.iso.datetime().meta({
      description:
        'Use with flashSale.endsAt so the countdown is right even if the visitor’s clock is wrong',
    }),
    sections: z.array(HomeSectionSchema),
  })
  .meta({ id: 'Home' });

export type Home = z.infer<typeof HomeSchema>;

export const JUST_FOR_YOU_PAGE_SIZE = 8;

export const JustForYouQuerySchema = z.object({
  page: z.coerce.number().int().min(1).max(1000).default(1),
  limit: z.coerce.number().int().min(1).max(24).default(JUST_FOR_YOU_PAGE_SIZE),
});
