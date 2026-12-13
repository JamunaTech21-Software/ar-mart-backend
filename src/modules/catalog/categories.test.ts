import request from 'supertest';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { createApp } from '../../app.js';
import { prisma } from '../../lib/prisma.js';
import { type CategoryRow, buildCategoryTree, categoryDetail } from './categories.service.js';

vi.mock('../../lib/logger.js', () => import('../../test/logger-mock.js'));
vi.mock('../../lib/prisma.js', () => ({
  prisma: { category: { findMany: vi.fn() }, product: { groupBy: vi.fn() } },
}));

const row = (
  id: number,
  slug: string,
  parentId: number | null,
  sortOrder: number,
  extra: Partial<CategoryRow> = {},
): CategoryRow => ({
  id,
  slug,
  nameBn: `${slug}-bn`,
  nameEn: `${slug}-en`,
  parentId,
  imagePath: null,
  icon: null,
  showInMenu: true,
  sortOrder,
  ...extra,
});

// Spices (1) › Ground (2), Whole (3); Rice (4); Honey (5, empty). Listed out of order on purpose.
const ROWS = [
  row(4, 'rice', null, 20, { icon: 'wheat' }),
  row(3, 'whole', 1, 30, { showInMenu: false }),
  row(1, 'spices', null, 10, { imagePath: 'categories/sample/spices.jpg' }),
  row(2, 'ground', 1, 20),
  row(5, 'honey', null, 30),
];
const COUNTS = new Map([
  [2, 9],
  [3, 4],
  [4, 3],
]);

describe('buildCategoryTree', () => {
  it('nests sub-categories in menu order and sums product counts upwards', () => {
    const { roots } = buildCategoryTree(ROWS, COUNTS);
    expect(roots.map((r) => r.slug)).toEqual(['spices', 'rice', 'honey']);
    const spices = roots[0];
    expect(spices?.children.map((c) => [c.slug, c.productCount])).toEqual([
      ['ground', 9],
      ['whole', 4],
    ]);
    expect(spices?.productCount).toBe(13);
    expect(roots.map((r) => r.productCount)).toEqual([13, 3, 0]);
  });

  it('builds full image URLs and keeps icons', () => {
    const { roots } = buildCategoryTree(ROWS, COUNTS);
    expect(roots[0]?.imageUrl).toBe('http://localhost:4100/uploads/categories/sample/spices.jpg');
    expect(roots[1]).toMatchObject({ imageUrl: null, icon: 'wheat' });
  });

  it('survives a missing parent and a parent loop', () => {
    const orphan = buildCategoryTree([row(7, 'orphan', 99, 1)], new Map([[7, 2]]));
    expect(orphan.roots.map((r) => [r.slug, r.productCount])).toEqual([['orphan', 2]]);
    const loop = buildCategoryTree([row(1, 'a', 2, 1), row(2, 'b', 1, 2)], new Map());
    expect(loop.roots).toEqual([]); // both claim the other as parent: not shown, and no hang
  });
});

describe('categoryDetail', () => {
  const tree = buildCategoryTree(ROWS, COUNTS);
  it('returns parent and breadcrumb for a sub-category', () => {
    const d = categoryDetail(tree, 'ground');
    expect(d.parent).toEqual({ slug: 'spices', nameBn: 'spices-bn', nameEn: 'spices-en' });
    expect(d.breadcrumb.map((b) => b.slug)).toEqual(['spices', 'ground']);
    expect(d.productCount).toBe(9);
  });
  it('returns children for a top-level category', () => {
    const d = categoryDetail(tree, 'spices');
    expect(d.parent).toBeNull();
    expect(d.breadcrumb.map((b) => b.slug)).toEqual(['spices']);
    expect(d.children.map((c) => c.slug)).toEqual(['ground', 'whole']);
  });
  it('throws 404 for an unknown slug', () => {
    expect(() => categoryDetail(tree, 'nope')).toThrow(expect.objectContaining({ status: 404 }));
  });
});

describe('category endpoints', () => {
  const app = createApp();
  beforeEach(() => {
    vi.mocked(prisma.category.findMany).mockResolvedValue(ROWS as never);
    vi.mocked(prisma.product.groupBy).mockResolvedValue(
      [...COUNTS].map(([categoryId, n]) => ({ categoryId, _count: { _all: n } })) as never,
    );
  });

  it('GET /api/v1/categories returns the tree', async () => {
    const res = await request(app).get('/api/v1/categories');
    expect(res.status).toBe(200);
    expect(res.body.data.map((c: { slug: string }) => c.slug)).toEqual(['spices', 'rice', 'honey']);
    expect(res.body.data[0].children[1]).toMatchObject({
      slug: 'whole',
      showInMenu: false,
      productCount: 4,
      children: [],
    });
  });

  it('counts only published products', async () => {
    await request(app).get('/api/v1/categories');
    expect(vi.mocked(prisma.product.groupBy).mock.calls[0]?.[0]).toMatchObject({
      where: { status: 'PUBLISHED' },
    });
  });

  it('GET /api/v1/categories/:slug returns one category', async () => {
    const res = await request(app).get('/api/v1/categories/ground');
    expect(res.status).toBe(200);
    expect(res.body.data).toMatchObject({
      slug: 'ground',
      productCount: 9,
      parent: { slug: 'spices' },
    });
  });

  it('unknown slug → 404 NOT_FOUND; malformed slug → 400 VALIDATION_ERROR', async () => {
    const missing = await request(app).get('/api/v1/categories/no-such-thing');
    expect(missing.status).toBe(404);
    expect(missing.body.error).toEqual({ code: 'NOT_FOUND', message: 'Category not found' });
    const bad = await request(app).get('/api/v1/categories/Bad_Slug!');
    expect(bad.status).toBe(400);
    expect(bad.body.error.code).toBe('VALIDATION_ERROR');
  });
});
