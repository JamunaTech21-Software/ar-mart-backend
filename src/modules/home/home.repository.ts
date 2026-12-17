import type { PrismaClient } from '../../generated/prisma/client.js';
import { type CategoryTree, loadCategoryTree } from '../catalog/categories.service.js';
import {
  productSummarySelect,
  type ProductSummaryRow,
  SHOWABLE_PRODUCT,
  variantSelect,
} from '../catalog/product-summary.js';

type Db = Pick<
  PrismaClient,
  'homeSection' | 'heroSlide' | 'category' | 'product' | 'flashSale' | 'testimonial'
>;

/** Products in this category make up the "Combo offers" section. */
export const COMBO_CATEGORY_SLUG = 'combo-offers';
const LIST_SIZE = 8;

export type RunningFlashSale = NonNullable<Awaited<ReturnType<typeof findRunningFlashSale>>>;

export function findRunningFlashSale(db: Pick<PrismaClient, 'flashSale'>, now: Date) {
  return db.flashSale.findFirst({
    where: { isActive: true, startsAt: { lte: now }, endsAt: { gt: now } },
    orderBy: [{ endsAt: 'asc' }, { id: 'asc' }],
    select: {
      id: true,
      titleBn: true,
      titleEn: true,
      endsAt: true,
      items: {
        orderBy: [{ sortOrder: 'asc' }, { id: 'asc' }],
        select: {
          salePrice: true,
          quantityLimit: true,
          soldCount: true,
          variant: {
            select: {
              ...variantSelect(now),
              product: { select: { ...productSummarySelect(now), status: true } },
            },
          },
        },
      },
    },
  });
}

/** "Just for you": products the admin marked "Show on homepage", newest first, paged. */
export async function justForYouPage(
  db: Pick<PrismaClient, 'product'>,
  page: number,
  limit: number,
  now: Date,
): Promise<{ rows: ProductSummaryRow[]; total: number }> {
  const where = { ...SHOWABLE_PRODUCT, showOnHomepage: true };
  const [rows, total] = await Promise.all([
    db.product.findMany({
      where,
      select: productSummarySelect(now),
      orderBy: [{ publishedAt: 'desc' }, { id: 'desc' }],
      skip: (page - 1) * limit,
      take: limit,
    }),
    db.product.count({ where }),
  ]);
  return { rows, total };
}

async function bestSellers(
  db: Pick<PrismaClient, 'product'>,
  now: Date,
): Promise<ProductSummaryRow[]> {
  const flagged = await db.product.findMany({
    where: { ...SHOWABLE_PRODUCT, isBestSeller: true },
    select: productSummarySelect(now),
    orderBy: [{ soldCount: 'desc' }, { id: 'asc' }],
    take: LIST_SIZE,
  });
  if (flagged.length > 0) return flagged;
  // Nothing flagged yet: fall back to what actually sells most.
  return db.product.findMany({
    where: SHOWABLE_PRODUCT,
    select: productSummarySelect(now),
    orderBy: [{ soldCount: 'desc' }, { id: 'asc' }],
    take: LIST_SIZE,
  });
}

export interface HomeData {
  now: Date;
  sections: { key: string; settings: unknown }[];
  slides: Awaited<ReturnType<Db['heroSlide']['findMany']>>;
  categoryTree: CategoryTree | null;
  flashSale: RunningFlashSale | null;
  bestSellers: ProductSummaryRow[];
  combos: ProductSummaryRow[];
  justForYou: { rows: ProductSummaryRow[]; total: number } | null;
  testimonials: Awaited<ReturnType<Db['testimonial']['findMany']>>;
}

/** Loads only what the enabled sections need, in parallel. */
export async function fetchHomeData(db: Db, now: Date): Promise<HomeData> {
  const sections = await db.homeSection.findMany({
    where: { enabled: true },
    orderBy: [{ sortOrder: 'asc' }, { key: 'asc' }],
    select: { key: true, settings: true },
  });
  const on = new Set(sections.map((s) => s.key));
  const [slides, categoryTree, flashSale, best, combos, justForYou, testimonials] =
    await Promise.all([
      on.has('HERO')
        ? db.heroSlide.findMany({
            where: {
              isActive: true,
              AND: [
                { OR: [{ startsAt: null }, { startsAt: { lte: now } }] },
                { OR: [{ endsAt: null }, { endsAt: { gt: now } }] },
              ],
            },
            orderBy: [{ sortOrder: 'asc' }, { id: 'asc' }],
          })
        : [],
      on.has('CATEGORIES') ? loadCategoryTree(db) : null,
      on.has('FLASH_SALE') ? findRunningFlashSale(db, now) : null,
      on.has('BEST_SELLERS') ? bestSellers(db, now) : [],
      on.has('COMBO_OFFERS')
        ? db.product.findMany({
            where: { ...SHOWABLE_PRODUCT, category: { slug: COMBO_CATEGORY_SLUG } },
            select: productSummarySelect(now),
            orderBy: [{ soldCount: 'desc' }, { id: 'asc' }],
            take: 6,
          })
        : [],
      on.has('JUST_FOR_YOU') ? justForYouPage(db, 1, 8, now) : null,
      on.has('TESTIMONIALS')
        ? db.testimonial.findMany({
            where: { isActive: true },
            orderBy: [{ sortOrder: 'asc' }, { id: 'asc' }],
            take: 12,
          })
        : [],
    ]);
  return {
    now,
    sections,
    slides,
    categoryTree,
    flashSale,
    bestSellers: best,
    combos,
    justForYou,
    testimonials,
  };
}
