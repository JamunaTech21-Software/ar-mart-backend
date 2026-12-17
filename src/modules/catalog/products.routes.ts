import { Router } from 'express';

import { notFound } from '../../lib/http/errors.js';
import { paginationMeta, sendOk } from '../../lib/http/response.js';
import { parseRequest } from '../../lib/http/validate.js';
import { prisma } from '../../lib/prisma.js';
import { loadCategoryTree } from './categories.service.js';
import { ProductSlugParamsSchema, ReviewsQuerySchema } from './product-detail.schemas.js';
import { findShowableProductId, getProductDetail } from './product-detail.service.js';
import { type ProductSummary, toProductSummary } from './product-summary.js';
import { loadCandidates, loadSummaries } from './products.repository.js';
import { ProductListQuerySchema } from './products.schemas.js';
import {
  buildFacets,
  categoryOptions,
  type Filters,
  type Ranked,
  searchTerms,
  shownVariant,
  sortProducts,
  subtreeIds,
} from './products.service.js';

export const productsRouter = Router();

const poisha = (taka: number | undefined) => (taka === undefined ? null : Math.round(taka * 100));

/**
 * GET /api/v1/products — category page, /offers and search results (PDF 02), with filters,
 * sorting, pages and filter counts.
 */
productsRouter.get('/products', async (req, res) => {
  const { query } = parseRequest(req, { query: ProductListQuerySchema });
  const tree = await loadCategoryTree(prisma);

  const scope = query.category === undefined ? null : tree.bySlug.get(query.category);
  if (scope === undefined) throw notFound('Category not found');

  const picked = (query.subcategory ?? []).flatMap((slug) => {
    const node = tree.bySlug.get(slug);
    return node ? subtreeIds(node) : [];
  });
  const filters: Filters = {
    // Only unknown slugs ticked → nothing matches (rather than silently showing everything).
    categoryIds: query.subcategory?.length ? new Set(picked) : null,
    minPrice: poisha(query.minPrice),
    maxPrice: poisha(query.maxPrice),
    weights: query.weight?.length ? new Set(query.weight) : null,
    inStock: query.inStock ?? false,
    onOffer: query.onOffer ?? false,
    minRating: query.minRating ?? null,
  };
  const terms = searchTerms(query.q);
  const sort = query.sort ?? (terms.length ? 'relevance' : 'popular');

  const now = new Date();
  const candidates = await loadCandidates(prisma, scope ? subtreeIds(scope) : null, terms, now);
  const matched = candidates.flatMap((product): Ranked[] => {
    const variant = shownVariant(product, filters);
    return variant ? [{ product, variant }] : [];
  });
  const pageRows = sortProducts(matched, sort, query.q).slice(
    (query.page - 1) * query.limit,
    query.page * query.limit,
  );

  const cards = new Map(
    (
      await loadSummaries(
        prisma,
        pageRows.map((r) => r.product.id),
        now,
      )
    ).map((row) => [row.id, row]),
  );
  const data = pageRows.flatMap(({ product, variant }): ProductSummary[] => {
    const row = cards.get(product.id);
    const card =
      row && toProductSummary(row, row.variants.find((v) => v.id === variant.id) ?? null);
    return card ? [card] : [];
  });

  sendOk(res, data, {
    ...paginationMeta(query.page, query.limit, matched.length),
    sort,
    facets: buildFacets(candidates, filters, categoryOptions(tree, scope)),
  });
});

/** GET /api/v1/products/:slug — the product page (PDF 03). Drafts → 404. */
productsRouter.get('/products/:slug', async (req, res) => {
  const { params } = parseRequest(req, { params: ProductSlugParamsSchema });
  sendOk(res, await getProductDetail(prisma, params.slug, new Date()));
});

/** GET /api/v1/products/:slug/reviews — approved reviews, newest first, paged. */
productsRouter.get('/products/:slug/reviews', async (req, res) => {
  const { params, query } = parseRequest(req, {
    params: ProductSlugParamsSchema,
    query: ReviewsQuerySchema,
  });
  const productId = await findShowableProductId(prisma, params.slug);
  const where = { productId, status: 'APPROVED' } as const;
  const [rows, total] = await Promise.all([
    prisma.review.findMany({
      where,
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      skip: (query.page - 1) * query.limit,
      take: query.limit,
      select: { id: true, rating: true, body: true, authorName: true, createdAt: true },
    }),
    prisma.review.count({ where }),
  ]);
  sendOk(
    res,
    rows.map((r) => ({ ...r, createdAt: r.createdAt.toISOString() })),
    paginationMeta(query.page, query.limit, total),
  );
});
