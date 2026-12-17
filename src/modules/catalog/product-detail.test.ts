import request from 'supertest';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { createApp } from '../../app.js';
import { prisma } from '../../lib/prisma.js';
import type * as Categories from './categories.service.js';
import { buildCategoryTree, loadCategoryTree } from './categories.service.js';
import { ratingBreakdown } from './product-detail.service.js';

vi.mock('../../lib/logger.js', () => import('../../test/logger-mock.js'));
vi.mock('../../lib/prisma.js', () => ({
  prisma: {
    product: { findFirst: vi.fn(), findMany: vi.fn() },
    review: { groupBy: vi.fn(), findMany: vi.fn(), count: vi.fn() },
    flashSaleItem: { findMany: vi.fn() },
    category: { findMany: vi.fn() },
  },
}));
vi.mock('./categories.service.js', async (importOriginal) => ({
  ...(await importOriginal<typeof Categories>()),
  loadCategoryTree: vi.fn(),
}));

const NOW = new Date('2026-12-14T10:00:00Z');
const variant = (
  id: number,
  grams: number,
  price: number,
  o: { compareAt?: number; stock?: number } = {},
) => ({
  id,
  productId: 1,
  labelBn: `${String(grams)} গ্রাম`,
  labelEn: `${String(grams)}g`,
  weightGrams: grams,
  sku: `SKU-${String(id)}`,
  price: price * 100,
  compareAtPrice: o.compareAt === undefined ? null : o.compareAt * 100,
  costPrice: 9900,
  stock: o.stock ?? 100,
  lowStockThreshold: 20,
  sortOrder: id,
  createdAt: NOW,
  updatedAt: NOW,
});
const PRODUCT = {
  id: 1,
  slug: 'chili-powder',
  nameBn: 'মরিচ গুঁড়া',
  nameEn: 'Chili Powder',
  shortDescriptionBn: 'ছোট',
  shortDescriptionEn: 'Short',
  descriptionBn: null,
  descriptionEn: '<p>Why</p>',
  usageBn: null,
  usageEn: '<ul><li>Dry</li></ul>',
  categoryId: 2,
  brandId: 1,
  status: 'PUBLISHED',
  showOnHomepage: true,
  allowPreorder: false,
  isNewArrival: false,
  isBestSeller: true,
  isHotDeal: false,
  isPureNatural: true,
  metaTitle: null,
  metaDescription: null,
  defaultVariantId: 11,
  ratingAverage: '4.74',
  reviewCount: 10,
  soldCount: 1240,
  publishedAt: NOW,
  createdAt: NOW,
  updatedAt: NOW,
  category: { slug: 'ground-spices' },
  brand: { name: 'AR Mart', slug: 'ar-mart' },
  images: [
    { path: 'products/sample/chili-powder.jpg' },
    { path: 'products/sample/chili-powder-2.jpg' },
  ],
  variants: [
    variant(10, 100, 80),
    variant(11, 250, 180, { compareAt: 210 }),
    variant(12, 1000, 650, { stock: 5 }),
  ],
};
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
    ],
    new Map(),
  );
const card = (id: number) => ({
  id,
  slug: `p${String(id)}`,
  nameBn: 'প',
  nameEn: `P${String(id)}`,
  allowPreorder: false,
  isNewArrival: false,
  isBestSeller: false,
  isHotDeal: false,
  isPureNatural: false,
  ratingAverage: '4',
  reviewCount: 1,
  soldCount: 1,
  images: [],
  defaultVariant: {
    id: id * 10,
    sku: `S${String(id)}`,
    labelBn: 'ক',
    labelEn: 'x',
    price: 10000,
    compareAtPrice: null,
    stock: 9,
    lowStockThreshold: 2,
    flashSaleItems: [],
  },
});

describe('ratingBreakdown', () => {
  it('5★ → 1★, always five rows, whole percents', () => {
    expect(
      ratingBreakdown(
        new Map([
          [5, 3],
          [4, 1],
        ]),
      ),
    ).toEqual([
      { stars: 5, count: 3, percent: 75 },
      { stars: 4, count: 1, percent: 25 },
      { stars: 3, count: 0, percent: 0 },
      { stars: 2, count: 0, percent: 0 },
      { stars: 1, count: 0, percent: 0 },
    ]);
    expect(ratingBreakdown(new Map()).every((r) => r.percent === 0)).toBe(true);
  });
});

describe('GET /api/v1/products/:slug', () => {
  const app = createApp();
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(NOW);
    vi.mocked(loadCategoryTree).mockResolvedValue(tree());
    vi.mocked(prisma.product.findFirst).mockResolvedValue(PRODUCT as never);
    vi.mocked(prisma.review.groupBy).mockResolvedValue([
      { rating: 5, _count: { _all: 8 } },
      { rating: 4, _count: { _all: 2 } },
    ] as never);
    vi.mocked(prisma.flashSaleItem.findMany).mockResolvedValue([
      {
        variantId: 11,
        salePrice: 16500,
        soldCount: 78,
        quantityLimit: 120,
        flashSale: { endsAt: new Date('2026-12-16T00:00:00Z') },
      },
    ] as never);
    vi.mocked(prisma.product.findMany)
      .mockReset()
      .mockResolvedValueOnce([card(2), card(3)] as never)
      .mockResolvedValueOnce([card(4), card(5)] as never);
  });

  it('returns the product page: Taka prices per chip, stock status, flash sale, breadcrumb, gallery, rating box', async () => {
    const res = await request(app).get('/api/v1/products/chili-powder');
    vi.useRealTimers();
    expect(res.status).toBe(200);
    const d = res.body.data;
    expect(d).toMatchObject({
      slug: 'chili-powder',
      nameEn: 'Chili Powder',
      descriptionEn: '<p>Why</p>',
      defaultVariantId: 11,
      category: { slug: 'ground-spices', nameEn: 'Ground spices' },
      breadcrumb: [{ slug: 'spices' }, { slug: 'ground-spices' }],
      brand: { name: 'AR Mart', slug: 'ar-mart' },
      images: [
        'http://localhost:4100/uploads/products/sample/chili-powder.jpg',
        'http://localhost:4100/uploads/products/sample/chili-powder-2.jpg',
      ],
      rating: {
        average: 4.7,
        count: 10,
        breakdown: [
          { stars: 5, count: 8, percent: 80 },
          { stars: 4, count: 2, percent: 20 },
          {},
          {},
          {},
        ],
      },
      seo: { metaTitle: null, metaDescription: null },
    });
    expect(d.variants).toEqual([
      expect.objectContaining({
        id: 10,
        price: 80,
        compareAtPrice: null,
        discountPercent: null,
        stockStatus: 'IN_STOCK',
        flashSale: null,
      }),
      expect.objectContaining({
        id: 11,
        price: 180,
        compareAtPrice: 210,
        discountPercent: 14,
        flashSale: {
          salePrice: 165,
          discountPercent: 8,
          endsAt: '2026-12-16T00:00:00.000Z',
          soldPercent: 65,
        },
      }),
      expect.objectContaining({ id: 12, weightGrams: 1000, price: 650, stockStatus: 'LOW_STOCK' }),
    ]);
    expect(JSON.stringify(d)).not.toMatch(/costPrice|"stock"|lowStockThreshold/);
  });

  it('related: same category first, topped up from the top-level category, never the product itself', async () => {
    const res = await request(app).get('/api/v1/products/chili-powder');
    vi.useRealTimers();
    expect(res.body.data.related.map((r: { id: number }) => r.id)).toEqual([2, 3, 4, 5]);
    const calls = vi.mocked(prisma.product.findMany).mock.calls.map((c) => c[0]?.where);
    expect(calls[0]).toMatchObject({ categoryId: { in: [2] }, id: { notIn: [1] } });
    expect(calls[1]).toMatchObject({ categoryId: { in: [1, 2] }, id: { notIn: [1, 2, 3] } });
  });

  it('only published products: the query filters by status; unknown → 404; bad slug → 400', async () => {
    vi.useRealTimers();
    await request(app).get('/api/v1/products/chili-powder');
    expect(vi.mocked(prisma.product.findFirst).mock.calls[0]?.[0]?.where).toMatchObject({
      slug: 'chili-powder',
      status: 'PUBLISHED',
    });
    vi.mocked(prisma.product.findFirst).mockResolvedValue(null);
    expect((await request(app).get('/api/v1/products/nope')).status).toBe(404);
    expect((await request(app).get('/api/v1/products/Bad_Slug')).status).toBe(400);
  });
});

describe('GET /api/v1/products/:slug/reviews', () => {
  const app = createApp();
  it('approved reviews, newest first, paged', async () => {
    vi.mocked(prisma.product.findFirst).mockResolvedValue({ id: 1 } as never);
    vi.mocked(prisma.review.findMany).mockResolvedValue([
      { id: 9, rating: 5, body: 'ভালো', authorName: 'রাহিমা', createdAt: NOW },
    ] as never);
    vi.mocked(prisma.review.count).mockResolvedValue(21);
    const res = await request(app).get('/api/v1/products/chili-powder/reviews?page=2&limit=10');
    expect(res.status).toBe(200);
    expect(res.body.data).toEqual([
      { id: 9, rating: 5, body: 'ভালো', authorName: 'রাহিমা', createdAt: NOW.toISOString() },
    ]);
    expect(res.body.meta).toEqual({ page: 2, limit: 10, total: 21, totalPages: 3 });
    expect(vi.mocked(prisma.review.findMany).mock.calls[0]?.[0]).toMatchObject({
      where: { productId: 1, status: 'APPROVED' },
      skip: 10,
      take: 10,
    });
  });

  it('unknown product → 404; limit over 50 → 400', async () => {
    vi.mocked(prisma.product.findFirst).mockResolvedValue(null);
    expect((await request(app).get('/api/v1/products/nope/reviews')).status).toBe(404);
    expect((await request(app).get('/api/v1/products/chili-powder/reviews?limit=51')).status).toBe(
      400,
    );
  });
});

describe('GET /api/v1/seo/sitemap', () => {
  const app = createApp();
  it('published products and all categories with dates; cacheable', async () => {
    vi.mocked(prisma.product.findMany)
      .mockReset()
      .mockResolvedValue([{ slug: 'chili-powder', updatedAt: NOW }] as never);
    vi.mocked(prisma.category.findMany).mockResolvedValue([
      { slug: 'spices', updatedAt: NOW },
    ] as never);
    const res = await request(app).get('/api/v1/seo/sitemap');
    expect(res.status).toBe(200);
    expect(res.headers['cache-control']).toBe('public, max-age=600');
    expect(res.body.data).toEqual({
      products: [{ slug: 'chili-powder', updatedAt: NOW.toISOString() }],
      categories: [{ slug: 'spices', updatedAt: NOW.toISOString() }],
    });
    expect(vi.mocked(prisma.product.findMany).mock.calls[0]?.[0]?.where).toMatchObject({
      status: 'PUBLISHED',
      defaultVariantId: { not: null },
    });
  });
});
