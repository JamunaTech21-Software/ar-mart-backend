import type { Prisma, PrismaClient } from '../../generated/prisma/client.js';
import { notFound } from '../../lib/http/errors.js';
import { discountPercent, toTaka } from '../../lib/money.js';
import { showRichText } from '../../lib/rich-text.js';
import { publicUrlFor } from '../uploads/storage.service.js';
import { categoryDetail, loadCategoryTree } from './categories.service.js';
import type { ProductDetail } from './product-detail.schemas.js';
import { flashSalePrice } from './flash-sale.js';
import {
  productSummarySelect,
  type ProductSummary,
  SHOWABLE_PRODUCT,
  stockStatus,
  toProductSummary,
} from './product-summary.js';
import { subtreeIds } from './products.service.js';

type Db = Pick<PrismaClient, 'product' | 'category' | 'review' | 'flashSaleItem'>;

const RELATED_COUNT = 4;

/** 5★ → 1★ rows with counts and whole percents (PDF 03 rating box). */
export function ratingBreakdown(counts: Map<number, number>) {
  const total = [...counts.values()].reduce((a, b) => a + b, 0);
  return [5, 4, 3, 2, 1].map((stars) => {
    const count = counts.get(stars) ?? 0;
    return { stars, count, percent: total ? Math.round((count / total) * 100) : 0 };
  });
}

/** Published product by slug, or 404 (drafts and products without a default variant are not public). */
export async function findShowableProductId(
  db: Pick<PrismaClient, 'product'>,
  slug: string,
): Promise<number> {
  const found = await db.product.findFirst({
    where: { slug, ...SHOWABLE_PRODUCT },
    select: { id: true },
  });
  if (!found) throw notFound('Product not found');
  return found.id;
}

/** The public product page. */
export const getProductDetail = (db: Db, slug: string, now: Date): Promise<ProductDetail> =>
  productDetail(db, { slug, ...SHOWABLE_PRODUCT }, now);

/** The same answer for any product with a default size, so staff can look at a draft. */
export async function productDetail(
  db: Db,
  where: Prisma.ProductWhereInput,
  now: Date,
): Promise<ProductDetail> {
  const p = await db.product.findFirst({
    where,
    include: {
      category: { select: { slug: true } },
      brand: { select: { name: true, slug: true } },
      images: { orderBy: [{ sortOrder: 'asc' }, { id: 'asc' }], select: { path: true } },
      variants: { orderBy: [{ sortOrder: 'asc' }, { id: 'asc' }] },
    },
  });
  if (!p?.defaultVariantId) throw notFound('Product not found'); // ids start at 1

  const [tree, ratingGroups, saleItems] = await Promise.all([
    loadCategoryTree(db),
    db.review.groupBy({
      by: ['rating'],
      where: { productId: p.id, status: 'APPROVED' },
      _count: { _all: true },
    }),
    db.flashSaleItem.findMany({
      where: {
        variantId: { in: p.variants.map((v) => v.id) },
        flashSale: { isActive: true, startsAt: { lte: now }, endsAt: { gt: now } },
      },
      select: {
        variantId: true,
        salePrice: true,
        soldCount: true,
        quantityLimit: true,
        flashSale: { select: { endsAt: true } },
      },
      orderBy: { flashSale: { endsAt: 'asc' } },
    }),
  ]);

  const crumbs = categoryDetail(tree, p.category.slug).breadcrumb;
  const sale = new Map<number, (typeof saleItems)[number]>();
  for (const item of saleItems) if (!sale.has(item.variantId)) sale.set(item.variantId, item);

  return {
    id: p.id,
    slug: p.slug,
    nameBn: p.nameBn,
    nameEn: p.nameEn,
    shortDescriptionBn: p.shortDescriptionBn,
    shortDescriptionEn: p.shortDescriptionEn,
    descriptionBn: showRichText(p.descriptionBn),
    descriptionEn: showRichText(p.descriptionEn),
    usageBn: showRichText(p.usageBn),
    usageEn: showRichText(p.usageEn),
    category: crumbs[crumbs.length - 1] ?? { slug: p.category.slug, nameBn: '', nameEn: '' },
    breadcrumb: crumbs,
    brand: p.brand,
    images: p.images.map((i) => publicUrlFor(i.path)),
    badges: {
      newArrival: p.isNewArrival,
      bestSeller: p.isBestSeller,
      hotDeal: p.isHotDeal,
      pureNatural: p.isPureNatural,
    },
    allowPreorder: p.allowPreorder,
    defaultVariantId: p.defaultVariantId,
    variants: p.variants.map((v) => {
      const s = sale.get(v.id);
      return {
        id: v.id,
        sku: v.sku,
        labelBn: v.labelBn,
        labelEn: v.labelEn,
        weightGrams: v.weightGrams,
        price: toTaka(v.price),
        compareAtPrice: v.compareAtPrice === null ? null : toTaka(v.compareAtPrice),
        discountPercent: discountPercent(v.price, v.compareAtPrice),
        stockStatus: stockStatus(v.stock, v.lowStockThreshold),
        flashSale: flashSalePrice(v.price, s ? [s] : []),
      };
    }),
    rating: {
      average: Math.round(Number(p.ratingAverage) * 10) / 10,
      count: p.reviewCount,
      breakdown: ratingBreakdown(new Map(ratingGroups.map((g) => [g.rating, g._count._all]))),
    },
    soldCount: p.soldCount,
    seo: { metaTitle: p.metaTitle, metaDescription: p.metaDescription },
    related: await relatedProducts(
      db,
      p.id,
      p.categoryId,
      tree.bySlug.get(crumbs[0]?.slug ?? ''),
      now,
    ),
    updatedAt: p.updatedAt.toISOString(),
  };
}

/**
 * Related products: best sellers from the same category, then from the same top-level category,
 * then from the whole shop, so the row is full whenever the shop has enough products.
 */
async function relatedProducts(
  db: Pick<PrismaClient, 'product'>,
  productId: number,
  categoryId: number,
  topLevel: Parameters<typeof subtreeIds>[0] | undefined,
  now: Date,
): Promise<ProductSummary[]> {
  const find = (categoryIds: number[] | null, exclude: number[], take: number) =>
    db.product.findMany({
      where: {
        ...SHOWABLE_PRODUCT,
        ...(categoryIds ? { categoryId: { in: categoryIds } } : {}),
        id: { notIn: exclude },
      },
      select: productSummarySelect(now),
      orderBy: [{ soldCount: 'desc' }, { id: 'asc' }],
      take,
    });
  const rows = await find([categoryId], [productId], RELATED_COUNT);
  for (const scope of [topLevel ? subtreeIds(topLevel) : null, null]) {
    if (rows.length >= RELATED_COUNT) break;
    const exclude = [productId, ...rows.map((r) => r.id)];
    rows.push(...(await find(scope, exclude, RELATED_COUNT - rows.length)));
  }
  return rows.map((r) => toProductSummary(r)).filter((s): s is ProductSummary => s !== null);
}
