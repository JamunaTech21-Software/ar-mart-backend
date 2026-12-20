import request from 'supertest';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { createApp } from '../../app.js';
import { discountPercent, toTaka } from '../../lib/money.js';
import { logLines } from '../../test/logger-mock.js';
import { buildCategoryTree } from '../catalog/categories.service.js';
import {
  type ProductSummaryRow,
  stockStatus,
  toProductSummary,
} from '../catalog/product-summary.js';
import type * as HomeRepository from './home.repository.js';
import { type HomeData, fetchHomeData, justForYouPage } from './home.repository.js';
import { buildHome, tilesInMenuOrder } from './home.service.js';

vi.mock('../../lib/logger.js', () => import('../../test/logger-mock.js'));
vi.mock('../../lib/prisma.js', () => ({ prisma: {} }));
vi.mock('./home.repository.js', async (importOriginal) => ({
  ...(await importOriginal<typeof HomeRepository>()),
  fetchHomeData: vi.fn(),
  justForYouPage: vi.fn(),
}));

const NOW = new Date('2026-12-13T10:00:00Z');
const variant = (over: Partial<ProductSummaryRow['defaultVariant'] & object> = {}) => ({
  id: 2,
  sku: 'AM-SP-001',
  labelBn: '২৫০ গ্রাম',
  labelEn: '250g',
  price: 18000,
  compareAtPrice: 21000,
  stock: 142,
  lowStockThreshold: 20,
  flashSaleItems: [],
  ...over,
});
const product = (id: number, over: Partial<ProductSummaryRow> = {}): ProductSummaryRow => ({
  id,
  slug: `p${String(id)}`,
  nameBn: `পণ্য ${String(id)}`,
  nameEn: `Product ${String(id)}`,
  allowPreorder: false,
  isNewArrival: false,
  isBestSeller: true,
  isHotDeal: false,
  isPureNatural: true,
  ratingAverage: '4.81' as never,
  reviewCount: 128,
  soldCount: 1240,
  defaultVariant: variant(),
  images: [{ path: 'products/sample/chili-powder.jpg' }],
  ...over,
});
const section = (key: string, settings: unknown = null) => ({ key, settings });
const empty = (over: Partial<HomeData> = {}): HomeData => ({
  now: NOW,
  sections: [],
  slides: [],
  categoryTree: null,
  flashSale: null,
  bestSellers: [],
  combos: [],
  justForYou: null,
  testimonials: [],
  ...over,
});

describe('money and product cards', () => {
  it('poisha → Taka; discount percent rounds and ignores non-discounts', () => {
    expect(toTaka(18000)).toBe(180);
    expect(toTaka(18050)).toBe(180.5);
    expect(discountPercent(18000, 21000)).toBe(14);
    expect(discountPercent(18000, null)).toBeNull();
    expect(discountPercent(18000, 18000)).toBeNull();
    expect(discountPercent(20000, 18000)).toBeNull();
  });

  it('stock status: out at 0, low at or below the threshold', () => {
    expect(stockStatus(0, 20)).toBe('OUT_OF_STOCK');
    expect(stockStatus(-1, 20)).toBe('OUT_OF_STOCK');
    expect(stockStatus(20, 20)).toBe('LOW_STOCK');
    expect(stockStatus(21, 20)).toBe('IN_STOCK');
  });

  it('builds the card (PDF 27): Taka prices, discount, badges, rating to one decimal, no stock number or cost', () => {
    const card = toProductSummary(product(1));
    expect(card).toEqual({
      id: 1,
      slug: 'p1',
      nameBn: 'পণ্য 1',
      nameEn: 'Product 1',
      imageUrl: 'http://localhost:4100/uploads/products/sample/chili-powder.jpg',
      variant: {
        id: 2,
        sku: 'AM-SP-001',
        labelBn: '২৫০ গ্রাম',
        labelEn: '250g',
        price: 180,
        compareAtPrice: 210,
        flashSale: null,
      },
      discountPercent: 14,
      stockStatus: 'IN_STOCK',
      allowPreorder: false,
      badges: { newArrival: false, bestSeller: true, hotDeal: false, pureNatural: true },
      rating: { average: 4.8, count: 128 },
      soldCount: 1240,
    });
    expect(JSON.stringify(card)).not.toMatch(/costPrice|"stock"|lowStockThreshold/);
  });

  it('flash sale: the card has the price the cart charges, only while units are left and it is cheaper', () => {
    const endsAt = new Date('2026-12-20T10:00:00Z');
    const card = (over: object = {}) => {
      const sale = { salePrice: 16500, quantityLimit: 100, soldCount: 65, ...over };
      const onSale = variant({ flashSaleItems: [{ ...sale, flashSale: { endsAt } }] });
      return toProductSummary(product(1, { defaultVariant: onSale }))?.variant;
    };
    expect(card()).toMatchObject({
      price: 180,
      compareAtPrice: 210,
      flashSale: {
        salePrice: 165,
        discountPercent: 8,
        endsAt: '2026-12-20T10:00:00.000Z',
        soldPercent: 65,
      },
    });
    expect(card({ soldCount: 100 })?.flashSale).toBeNull();
    expect(card({ salePrice: 18000 })?.flashSale).toBeNull();
  });

  it('no default variant → no card; no image → imageUrl null', () => {
    expect(toProductSummary(product(1, { defaultVariant: null }))).toBeNull();
    expect(toProductSummary(product(1, { images: [] }))?.imageUrl).toBeNull();
  });
});

describe('buildHome', () => {
  it('keeps the admin order and leaves out sections with nothing to show', () => {
    const home = buildHome(
      empty({
        sections: [
          section('TESTIMONIALS'),
          section('BEST_SELLERS'),
          section('FLASH_SALE'),
          section('COMBO_OFFERS'),
        ],
        bestSellers: [product(1)],
        testimonials: [
          {
            id: 1,
            quoteBn: 'ভালো',
            quoteEn: null,
            authorName: 'রাহিমা',
            locationBn: null,
            locationEn: null,
            rating: 5,
            isActive: true,
            sortOrder: 1,
            createdAt: NOW,
            updatedAt: NOW,
          },
        ],
      }),
    );
    expect(home.serverTime).toBe(NOW.toISOString());
    expect(home.sections.map((s) => s.key)).toEqual(['TESTIMONIALS', 'BEST_SELLERS']);
  });

  it('HERO: slides with full image URLs and promo tiles from settings', () => {
    const home = buildHome(
      empty({
        sections: [
          section('HERO', {
            promoTiles: [
              {
                imagePath: 'banners/sample/promo-cumin.jpg',
                linkUrl: '/product/cumin-powder',
                altBn: 'জিরা',
                altEn: 'Cumin',
              },
            ],
          }),
        ],
        slides: [
          {
            id: 1,
            headlineBn: 'খাঁটি মশলা',
            headlineEn: 'Pure spices',
            subtitleBn: null,
            subtitleEn: null,
            ctaLabelBn: null,
            ctaLabelEn: null,
            linkUrl: '/category/spices',
            desktopImagePath: 'banners/sample/a.jpg',
            mobileImagePath: 'banners/sample/b.jpg',
            startsAt: null,
            endsAt: null,
            isActive: true,
            sortOrder: 1,
            createdAt: NOW,
            updatedAt: NOW,
          },
        ],
      }),
    );
    expect(home.sections[0]).toMatchObject({
      key: 'HERO',
      slides: [
        {
          headlineEn: 'Pure spices',
          desktopImageUrl: 'http://localhost:4100/uploads/banners/sample/a.jpg',
          mobileImageUrl: 'http://localhost:4100/uploads/banners/sample/b.jpg',
        },
      ],
      promoTiles: [
        {
          imageUrl: 'http://localhost:4100/uploads/banners/sample/promo-cumin.jpg',
          linkUrl: '/product/cumin-powder',
        },
      ],
    });
    expect(JSON.stringify(home)).not.toContain('desktopImagePath');
  });

  it('CATEGORIES: tiles from settings (category or link) plus top-level categories with products, skipping unknown slugs; falls back to top-level categories', () => {
    const tree = buildCategoryTree(
      [
        {
          id: 1,
          slug: 'spices',
          nameBn: 'মশলা',
          nameEn: 'Spices',
          parentId: null,
          imagePath: null,
          icon: 'pepper',
          showInMenu: true,
          sortOrder: 1,
        },
        {
          id: 2,
          slug: 'ground-spices',
          nameBn: 'গুঁড়া',
          nameEn: 'Ground spices',
          parentId: 1,
          imagePath: null,
          icon: null,
          showInMenu: false,
          sortOrder: 2,
        },
      ],
      new Map([[2, 9]]),
    );
    const configured = buildHome(
      empty({
        categoryTree: tree,
        sections: [
          section('CATEGORIES', {
            tiles: [
              { categorySlug: 'ground-spices' },
              { categorySlug: 'deleted' },
              { labelBn: 'অফার জোন', labelEn: 'Offer zone', icon: 'tag', linkUrl: '/offers' },
            ],
          }),
        ],
      }),
    );
    expect(configured.sections[0]).toEqual({
      key: 'CATEGORIES',
      tiles: [
        expect.objectContaining({ slug: 'ground-spices' }),
        {
          type: 'category',
          slug: 'spices',
          nameBn: 'মশলা',
          nameEn: 'Spices',
          imageUrl: null,
          icon: 'pepper',
          productCount: 9,
          linkUrl: '/category/spices',
        },
        {
          type: 'link',
          slug: null,
          nameBn: 'অফার জোন',
          nameEn: 'Offer zone',
          imageUrl: null,
          icon: 'tag',
          productCount: null,
          linkUrl: '/offers',
        },
      ],
    });
    const fallback = buildHome(empty({ categoryTree: tree, sections: [section('CATEGORIES')] }));
    expect(fallback.sections[0]).toMatchObject({ tiles: [{ slug: 'spices', productCount: 9 }] });
  });

  it('CATEGORIES: tiles of one level follow the menu order; others keep their place', () => {
    const row = (id: number, slug: string, parentId: number | null, sortOrder: number) => ({
      id,
      slug,
      nameBn: slug,
      nameEn: slug,
      parentId,
      imagePath: null,
      icon: null,
      showInMenu: true,
      sortOrder,
    });
    const tree = buildCategoryTree(
      [
        row(1, 'spices', null, 30),
        row(2, 'ground', 1, 10),
        row(3, 'rice', null, 10),
        row(4, 'honey', null, 20),
        row(5, 'new', null, 15),
        row(6, 'new-empty', null, 16),
      ],
      new Map([[5, 1]]),
    );
    const tile = (categorySlug: string) => ({ categorySlug });
    const offer = { labelBn: 'অ', labelEn: 'Offer', icon: 'tag' as const, linkUrl: '/offers' };
    const tiles = [tile('spices'), tile('ground'), tile('rice'), tile('honey'), offer];
    const slugs = tilesInMenuOrder(tree, tiles).map((t) => ('slug' in t ? t.slug : t.linkUrl));
    expect(slugs).toEqual(['rice', 'ground', 'new', 'honey', 'spices', '/offers']);
  });

  it('FLASH_SALE: sale price vs normal price, sold %, end time; unpublished products left out', () => {
    const item = (id: number, status: 'PUBLISHED' | 'DRAFT', soldCount: number) => ({
      salePrice: 16500,
      quantityLimit: 120,
      soldCount,
      variant: { ...variant(), product: { ...product(id), status } },
    });
    const home = buildHome(
      empty({
        sections: [section('FLASH_SALE')],
        flashSale: {
          id: 7,
          titleBn: 'ফ্ল্যাশ সেল',
          titleEn: 'Flash sale',
          endsAt: new Date('2026-12-16T00:00:00Z'),
          items: [item(1, 'PUBLISHED', 78), item(2, 'DRAFT', 1), item(3, 'PUBLISHED', 500)],
        },
      }),
    );
    const sale = home.sections[0];
    expect(sale?.key).toBe('FLASH_SALE');
    if (sale?.key !== 'FLASH_SALE') return;
    expect(sale.flashSale.endsAt).toBe('2026-12-16T00:00:00.000Z');
    expect(sale.flashSale.items.map((i) => i.product.id)).toEqual([1, 3]);
    expect(sale.flashSale.items[0]).toMatchObject({
      salePrice: 165,
      regularPrice: 180,
      discountPercent: 8,
      soldCount: 78,
      quantityLimit: 120,
      soldPercent: 65,
    });
    expect(sale.flashSale.items[1]?.soldPercent).toBe(100);
  });

  it('JUST_FOR_YOU: first page with hasMore; BRAND_BANNER image URLs; bad settings are ignored and logged', () => {
    logLines.length = 0;
    const home = buildHome(
      empty({
        sections: [
          section('JUST_FOR_YOU'),
          section('BRAND_BANNER', {
            banner: {
              headlineBn: 'খাঁটি',
              headlineEn: 'Pure',
              ctaLabelBn: 'অর্ডার',
              ctaLabelEn: 'Order',
              linkUrl: '/offers',
              imagePaths: ['products/sample/a.jpg'],
            },
          }),
          section('TRUST_STRIP', { badges: 'oops' }),
        ],
        justForYou: { rows: [product(1), product(2)], total: 10 },
      }),
    );
    expect(home.sections.map((s) => s.key)).toEqual(['JUST_FOR_YOU', 'BRAND_BANNER']);
    expect(home.sections[0]).toMatchObject({ hasMore: true });
    expect(home.sections[1]).toMatchObject({
      banner: { textBn: null, imageUrls: ['http://localhost:4100/uploads/products/sample/a.jpg'] },
    });
    expect(JSON.stringify(logLines)).toContain('Invalid home section settings');
  });
});

describe('endpoints', () => {
  const app = createApp();
  beforeEach(() => {
    vi.mocked(fetchHomeData).mockResolvedValue(
      empty({ sections: [section('BEST_SELLERS')], bestSellers: [product(1)] }),
    );
    vi.mocked(justForYouPage).mockResolvedValue({ rows: [product(9), product(10)], total: 10 });
  });

  it('GET /api/v1/home', async () => {
    const res = await request(app).get('/api/v1/home');
    expect(res.status).toBe(200);
    expect(res.body.data.sections[0]).toMatchObject({
      key: 'BEST_SELLERS',
      products: [{ id: 1, variant: { price: 180 } }],
    });
  });

  it('GET /api/v1/home/just-for-you pages with meta', async () => {
    const res = await request(app).get('/api/v1/home/just-for-you?page=2');
    expect(res.status).toBe(200);
    expect(vi.mocked(justForYouPage).mock.calls[0]?.slice(1, 3)).toEqual([2, 8]);
    expect(res.body.meta).toEqual({ page: 2, limit: 8, total: 10, totalPages: 2 });
    expect(res.body.data.map((p: { id: number }) => p.id)).toEqual([9, 10]);
  });

  it('rejects bad paging', async () => {
    for (const q of ['page=0', 'limit=99', 'page=abc']) {
      const res = await request(app).get(`/api/v1/home/just-for-you?${q}`);
      expect(res.status).toBe(400);
    }
  });
});
