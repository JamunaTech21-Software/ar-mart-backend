import type { Prisma, PrismaClient } from '../../generated/prisma/client.js';
import { PRODUCT_SUMMARY_SELECT, SHOWABLE_PRODUCT, VARIANT_SELECT } from './product-summary.js';
import type { Candidate } from './products.service.js';

type Db = Pick<PrismaClient, 'product'>;

/** Prisma's `contains` passes % and _ to LIKE as wildcards; escape them so they match literally. */
export const likeLiteral = (term: string) => term.replace(/[\\%_]/g, (c) => `\\${c}`);

/**
 * Every showable product in scope (category subtree and search words), with just what filtering,
 * counting and sorting need. Filters, counts and sorting then run in memory, which gives exact
 * counts for every filter option in one query. Fine for a shop catalogue (a few thousand products);
 * beyond that, move this to a search index.
 */
export async function loadCandidates(
  db: Db,
  scopeIds: number[] | null,
  terms: string[],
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
        },
      },
    },
  });
  return rows.map(({ ratingAverage, ...r }) => ({
    ...r,
    rating: Number(ratingAverage),
  }));
}

/** Card data for one page of products, with all variants so the shown one can be picked. */
export function loadSummaries(db: Db, ids: number[]) {
  return db.product.findMany({
    where: { id: { in: ids } },
    select: { ...PRODUCT_SUMMARY_SELECT, variants: { select: VARIANT_SELECT } },
  });
}
