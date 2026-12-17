import request from 'supertest';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { createApp } from '../../app.js';
import { buildCategoryTree, loadCategoryTree } from './categories.service.js';
import { atChargedPrice } from './flash-sale.js';
import type { ProductSummaryRow } from './product-summary.js';
import type * as Categories from './categories.service.js';
import type * as Repo from './products.repository.js';
import { likeLiteral, loadCandidates, loadSummaries } from './products.repository.js';
import { ProductListQuerySchema } from './products.schemas.js';
import {
  buildFacets,
  type Candidate,
  type Filters,
  NO_FILTERS,
  relevance,
  shownVariant,
  sortProducts,
} from './products.service.js';

vi.mock('../../lib/logger.js', () => import('../../test/logger-mock.js'));
vi.mock('../../lib/prisma.js', () => ({ prisma: {} }));
vi.mock('./categories.service.js', async (importOriginal) => ({
  ...(await importOriginal<typeof Categories>()),
  loadCategoryTree: vi.fn(),
}));
vi.mock('./products.repository.js', async (importOriginal) => ({
  ...(await importOriginal<typeof Repo>()),
  loadCandidates: vi.fn(),
  loadSummaries: vi.fn(),
}));

// spices(1) > ground(2), whole(3); honey(4)
const tree = () =>
  buildCategoryTree(
    [
      {
        id: 1,
        slug: 'spices',
        nameBn: 'মশলা',
        nameEn: 'Spices',
        parentId: null,
        imagePath: null,
        icon: null,
        showInMenu: true,
        sortOrder: 1,
      },
      {
        id: 2,
        slug: 'ground-spices',
        nameBn: 'গুঁড়া মশলা',
        nameEn: 'Ground spices',
        parentId: 1,
        imagePath: null,
        icon: null,
        showInMenu: true,
        sortOrder: 1,
      },
      {
        id: 3,
        slug: 'whole-spices',
        nameBn: 'আস্ত মশলা',
        nameEn: 'Whole spices',
        parentId: 1,
        imagePath: null,
        icon: null,
        showInMenu: true,
        sortOrder: 2,
      },
      {
        id: 4,
        slug: 'honey',
        nameBn: 'মধু',
        nameEn: 'Honey',
        parentId: null,
        imagePath: null,
        icon: null,
        showInMenu: true,
        sortOrder: 2,
      },
    ],
    new Map(),
  );

let vid = 100;
const v = (
  grams: number | null,
  price: number,
  o: { compareAt?: number; stock?: number } = {},
) => ({
  id: ++vid,
  sku: `SKU-${String(vid)}`,
  labelBn: `${String(grams)} গ্রাম`,
  labelEn: `${String(grams)}g`,
  weightGrams: grams,
  price: price * 100,
  compareAtPrice: o.compareAt === undefined ? null : o.compareAt * 100,
  stock: o.stock ?? 50,
});
const cand = (
  id: number,
  nameEn: string,
  categoryId: number,
  variants: Candidate['variants'],
  o: Partial<Candidate> = {},
): Candidate => ({
  id,
  nameBn: `পণ্য ${String(id)}`,
  nameEn,
  categoryId,
  soldCount: 0,
  publishedAt: new Date(2026, 0, id),
  rating: 4.5,
  defaultVariantId: variants[0]?.id ?? null,
  variants,
  ...o,
});

// chili: 250g default ৳180 (was 210), 1kg ৳650 low; cumin 250g out of stock, 500g in stock; cinnamon whole 100g; honey 500g
const chili = cand(1, 'Chili Powder', 2, [v(250, 180, { compareAt: 210 }), v(1000, 650)], {
  soldCount: 900,
});
const cumin = cand(
  2,
  'Cumin Powder',
  2,
  [v(250, 260, { stock: 0 }), v(500, 500, { compareAt: 560 })],
  { soldCount: 500, rating: 3.9 },
);
const cinnamon = cand(3, 'Cinnamon', 3, [v(100, 90)], { soldCount: 100 });
const honey = cand(4, 'Sundarban Honey', 4, [v(500, 650, { compareAt: 720 })], { soldCount: 700 });
const noVariant = cand(5, 'Broken', 2, [], { defaultVariantId: null });
const ALL = [chili, cumin, cinnamon, honey, noVariant];
const f = (o: Partial<Filters>): Filters => ({ ...NO_FILTERS, ...o });

describe('shownVariant', () => {
  it('default variant without filters; products without a default never show', () => {
    expect(shownVariant(chili, NO_FILTERS)?.weightGrams).toBe(250);
    expect(shownVariant(noVariant, NO_FILTERS)).toBeNull();
  });

  it('a filter that rules out the default shows the first variant that passes', () => {
    expect(shownVariant(chili, f({ weights: new Set([1000]) }))?.price).toBe(65000);
    expect(shownVariant(cumin, f({ inStock: true }))?.weightGrams).toBe(500);
    expect(shownVariant(chili, f({ minPrice: 60000 }))?.weightGrams).toBe(1000);
    expect(shownVariant(cumin, f({ onOffer: true }))?.weightGrams).toBe(500);
    expect(shownVariant(cinnamon, f({ onOffer: true }))).toBeNull();
    expect(shownVariant(chili, f({ weights: new Set([500]) }))).toBeNull();
  });

  it('product-level filters: categories and rating', () => {
    expect(shownVariant(chili, f({ categoryIds: new Set([3]) }))).toBeNull();
    expect(shownVariant(cumin, f({ minRating: 4 }))).toBeNull();
    expect(shownVariant(chili, f({ minRating: 4 }))).not.toBeNull();
  });
});

describe('buildFacets', () => {
  it('counts each option as if ticked alone, other filters kept; price limits ignore the price filter', () => {
    const t = tree();
    const spices = t.bySlug.get('spices');
    if (!spices) throw new Error('tree');
    const facets = buildFacets(
      [chili, cumin, cinnamon],
      f({ inStock: true, maxPrice: 20000 }),
      spices.children,
    );
    expect(facets.categories).toEqual([
      { slug: 'ground-spices', nameBn: 'গুঁড়া মশলা', nameEn: 'Ground spices', count: 1 },
      { slug: 'whole-spices', nameBn: 'আস্ত মশলা', nameEn: 'Whole spices', count: 1 },
    ]);
    expect(facets.price).toEqual({ min: 90, max: 500 });
    expect(facets.weights.map((w) => [w.grams, w.labelEn, w.count])).toEqual([
      [100, '100g', 1],
      [250, '250g', 1],
      [500, '500g', 0],
      [1000, '1000g', 0],
    ]);
    expect(facets.inStock).toBe(2);
    expect(facets.onOffer).toBe(1);
    expect(facets.rating4Plus).toBe(2);
  });

  it('nothing matches → price null and zero counts', () => {
    const facets = buildFacets([], NO_FILTERS, []);
    expect(facets).toEqual({
      categories: [],
      price: null,
      weights: [],
      inStock: 0,
      onOffer: 0,
      rating4Plus: 0,
    });
  });
});

describe('sorting and search ranking', () => {
  const ranked = [chili, cumin, cinnamon, honey].flatMap((p) => {
    const variant = shownVariant(p, NO_FILTERS);
    return variant ? [{ product: p, variant }] : [];
  });
  const ids = (sort: Parameters<typeof sortProducts>[1], q?: string) =>
    sortProducts(ranked, sort, q).map((r) => r.product.id);

  it('popular, newest, price both ways', () => {
    expect(ids('popular')).toEqual([1, 4, 2, 3]);
    expect(ids('newest')).toEqual([4, 3, 2, 1]);
    expect(ids('price_asc')).toEqual([3, 1, 2, 4]);
    expect(ids('price_desc')).toEqual([4, 2, 1, 3]);
  });

  it('relevance: whole name > SKU > name start > contains > all words; ties by popularity', () => {
    expect(relevance(chili, 'chili powder')).toBe(100);
    expect(relevance(chili, chili.variants[0]?.sku ?? '')).toBe(90);
    expect(relevance(chili, 'CHI')).toBe(70);
    expect(relevance(chili, 'powder')).toBe(50);
    expect(relevance(chili, 'powder chili')).toBe(30);
    expect(ids('relevance', 'powder')).toEqual([1, 2, 4, 3]);
    expect(ids('relevance', 'cumin')).toEqual([2, 1, 4, 3]);
  });

  it('search words are matched literally (no LIKE wildcards)', () => {
    expect(likeLiteral('100%_off\\')).toBe('100\\%\\_off\\\\');
  });
});

describe('flash-sale prices', () => {
  it('filters and sorting use the price charged now', () => {
    const base = { id: 1, price: 18000, compareAtPrice: 21000 };
    const sale = {
      salePrice: 16500,
      quantityLimit: 10,
      soldCount: 9,
      flashSale: { endsAt: new Date() },
    };
    expect(atChargedPrice({ ...base, flashSaleItems: [sale] })).toEqual({
      id: 1,
      price: 16500,
      compareAtPrice: 18000,
    });
    expect(atChargedPrice({ ...base, flashSaleItems: [{ ...sale, soldCount: 10 }] })).toEqual(base);
    expect(atChargedPrice({ ...base, flashSaleItems: [] })).toEqual(base);
  });
});

describe('query parsing', () => {
  it('lists from commas or repeated params; flags; defaults', () => {
    const q = ProductListQuerySchema.parse({
      subcategory: ['a,b', 'c'],
      weight: '250, 1000',
      inStock: 'true',
      onOffer: '0',
      q: '  ',
    });
    expect(q).toMatchObject({
      subcategory: ['a', 'b', 'c'],
      weight: [250, 1000],
      inStock: true,
      onOffer: false,
      page: 1,
      limit: 12,
    });
    expect(q.q).toBeUndefined();
  });

  it('rejects bad values', () => {
    for (const bad of [
      { minPrice: '900', maxPrice: '100' },
      { weight: 'abc' },
      { sort: 'cheap' },
      { limit: '49' },
      { minRating: '6' },
      { category: 'Bad Slug' },
      { q: 'x'.repeat(101) },
    ]) {
      expect(ProductListQuerySchema.safeParse(bad).success).toBe(false);
    }
  });
});

describe('GET /api/v1/products', () => {
  const app = createApp();
  const summaryRow = (c: Candidate): ProductSummaryRow & { variants: unknown[] } => {
    const variants = c.variants.map(({ weightGrams: _w, ...rest }) => ({
      ...rest,
      lowStockThreshold: 20,
      flashSaleItems: [],
    }));
    return {
      id: c.id,
      slug: `p${String(c.id)}`,
      nameBn: c.nameBn,
      nameEn: c.nameEn,
      allowPreorder: false,
      isNewArrival: false,
      isBestSeller: false,
      isHotDeal: false,
      isPureNatural: false,
      ratingAverage: String(c.rating) as never,
      reviewCount: 3,
      soldCount: c.soldCount,
      defaultVariant: variants[0] ?? null,
      images: [],
      variants,
    };
  };
  beforeEach(() => {
    vi.mocked(loadCategoryTree).mockResolvedValue(tree());
    vi.mocked(loadCandidates).mockImplementation((_db, scope) =>
      Promise.resolve(ALL.filter((p) => !scope || scope.includes(p.categoryId))),
    );
    vi.mocked(loadSummaries).mockImplementation(
      (_db, ids) => Promise.resolve(ALL.filter((p) => ids.includes(p.id)).map(summaryRow)) as never,
    );
  });

  it('category page: subtree scope, popular order, Taka prices, pages and facets', async () => {
    const res = await request(app).get('/api/v1/products?category=spices&limit=2');
    expect(res.status).toBe(200);
    expect(vi.mocked(loadCandidates).mock.calls[0]?.[1]).toEqual([1, 2, 3]);
    expect(res.body.data.map((p: { id: number }) => p.id)).toEqual([1, 2]);
    expect(res.body.data[0].variant).toMatchObject({ price: 180, compareAtPrice: 210 });
    expect(res.body.meta).toMatchObject({
      page: 1,
      limit: 2,
      total: 3,
      totalPages: 2,
      sort: 'popular',
    });
    expect(res.body.meta.facets.categories.map((c: { slug: string }) => c.slug)).toEqual([
      'ground-spices',
      'whole-spices',
    ]);
  });

  it('weight filter: the card shows the matching variant and its price', async () => {
    const res = await request(app).get('/api/v1/products?category=spices&weight=1000');
    expect(res.body.data).toHaveLength(1);
    expect(res.body.data[0].variant).toMatchObject({
      labelEn: '1000g',
      price: 650,
      compareAtPrice: null,
    });
    expect(res.body.data[0].stockStatus).toBe('IN_STOCK');
  });

  it('subcategory checkboxes, unknown slugs ignored; only unknown → nothing', async () => {
    const one = await request(app).get('/api/v1/products?subcategory=whole-spices,missing');
    expect(one.body.data.map((p: { id: number }) => p.id)).toEqual([3]);
    const none = await request(app).get('/api/v1/products?subcategory=missing');
    expect(none.body.meta.total).toBe(0);
  });

  it('search defaults to relevance and passes the words to the query', async () => {
    const res = await request(app).get('/api/v1/products?q=Chili%20Powder');
    expect(res.body.meta.sort).toBe('relevance');
    expect(vi.mocked(loadCandidates).mock.calls[0]?.[2]).toEqual(['chili', 'powder']);
  });

  it('unknown category → 404; bad query → 400', async () => {
    expect((await request(app).get('/api/v1/products?category=nope')).status).toBe(404);
    expect((await request(app).get('/api/v1/products?minPrice=9&maxPrice=1')).status).toBe(400);
  });
});
