import type { Prisma, PrismaClient } from '../../generated/prisma/client.js';
import { atChargedPrice, runningSaleItems } from './flash-sale.js';
import { productSummarySelect, SHOWABLE_PRODUCT, variantSelect } from './product-summary.js';
import type { Candidate } from './products.service.js';

type Db = Pick<PrismaClient, 'product'>;

/** Prisma's `contains` passes % and _ to LIKE as wildcards; escape them so they match literally. */
export const likeLiteral = (term: string) => term.replace(/[\\%_]/g, (c) => `\\${c}`);

/**
 * Every showable product in scope (category subtree and search words), with just what filtering,
 * counting and sorting need. Filters, counts and sorting then run in memory, which gives exact
 * counts for every filter option in one query. Prices are the ones charged now (flash sales included). Fine for a shop catalogue (a few thousand products);
 * beyond that, move this to a search index.
 */
export async function loadCandidates(
  db: Db,
  scopeIds: number[] | null,
  terms: string[],
  now: Date,
): Promise<Candidate[]> {
  const where: Prisma.ProductWhereInput = {
    ...SHOWABLE_PRODUCT,
    ...(scopeIds ? { categoryId: { in: scopeIds } } : {}),
    ...(terms.length
      ? {
          AND: terms.map(likeLiteral).map((t) => ({
            OR: [
              { nameEn: { contains: t } },
              { nameBn: { contains: t } },
              { variants: { some: { sku: { contains: t } } } },
              { tags: { some: { tag: { name: { contains: t } } } } },
            ],
          })),
        }
      : {}),
  };
  const rows = await db.product.findMany({
    where,
    select: {
      id: true,
      nameBn: true,
      nameEn: true,
      categoryId: true,
      soldCount: true,
      publishedAt: true,
      ratingAverage: true,
      defaultVariantId: true,
      variants: {
        orderBy: [{ sortOrder: 'asc' }, { id: 'asc' }],
        select: {
          id: true,
          sku: true,
          labelBn: true,
          labelEn: true,
          weightGrams: true,
          price: true,
          compareAtPrice: true,
          stock: true,
          flashSaleItems: runningSaleItems(now),
        },
      },
    },
  });
  return rows.map(({ ratingAverage, variants, ...r }) => ({
    ...r,
    variants: variants.map(atChargedPrice),
    rating: Number(ratingAverage),
  }));
}

/** Card data for one page of products, with all variants so the shown one can be picked. */
export function loadSummaries(db: Db, ids: number[], now: Date) {
  return db.product.findMany({
    where: { id: { in: ids } },
    select: { ...productSummarySelect(now), variants: { select: variantSelect(now) } },
  });
}
