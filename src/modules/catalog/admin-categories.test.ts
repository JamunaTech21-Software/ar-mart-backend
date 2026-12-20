import request from 'supertest';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { createApp } from '../../app.js';
import { freeSlug, slugify } from '../../lib/slug.js';
import { fakeDb, resetFakeDb } from '../../test/fake-auth-db.js';
import { staffCookie } from '../../test/staff-login.js';
import type { AdminCategory } from './admin-categories.schemas.js';
import { renameInJson, renameLink } from './shop-links.js';

vi.mock('../../lib/logger.js', () => import('../../test/logger-mock.js'));
vi.mock('../../lib/prisma.js', async () => ({
  prisma: (await import('../../test/fake-auth-db.js')).fakeDb,
}));
vi.mock('../uploads/storage.service.js', async (original) => ({
  ...(await original<object>()),
  fileExists: (path: string) => Promise.resolve(!path.includes('missing')),
}));

const app = createApp();
let cookie = '';
const call = (method: 'get' | 'post' | 'patch' | 'put' | 'delete', path = '', body?: object) =>
  request(app)[method](`/api/v1/admin/categories${path}`).set('Cookie', cookie).send(body);
const id = (slug: string) => Number(fakeDb.category.rows().find((c) => c.slug === slug)?.id);
const tree = async () => (await call('get')).body.data as AdminCategory[];
const at = (slug: string) => `/${String(id(slug))}`;

beforeEach(async () => {
  resetFakeDb();
  cookie = await staffCookie('STORE_MANAGER');
  const add = (slug: string, sortOrder: number, parentId: number | null = null) =>
    fakeDb.category.create({
      data: { slug, nameBn: `${slug}-bn`, nameEn: slug, sortOrder, parentId, showInMenu: false },
    });
  const spices = await add('spices', 10);
  await add('ground', 10, spices.id);
  await add('whole', 20, spices.id);
  await add('rice', 20);
  await add('combo-offers', 30);
  for (const [n, slug] of ['ground', 'ground', 'rice'].entries()) {
    await fakeDb.product.create({
      data: { id: n + 1, categoryId: id(slug), status: n === 0 ? 'DRAFT' : 'PUBLISHED' },
    });
  }
});

describe('slugs', () => {
  it('are made from English text and kept unique', () => {
    expect(slugify(' Oil & Ghee ')).toBe('oil-ghee');
    expect(slugify("Café's Best 100%")).toBe('cafes-best-100');
    expect(slugify('আচার')).toBe('');
    expect(freeSlug('tea', new Set(['tea', 'tea-2']))).toBe('tea-3');
  });
});

describe('admin categories', () => {
  it('needs a staff login', async () => {
    expect((await request(app).get('/api/v1/admin/categories')).status).toBe(401);
  });

  it('lists the tree with categories outside the menu and drafts counted', async () => {
    const data = await tree();
    expect(data.map((c) => [c.slug, c.productCount, c.isFixed])).toEqual([
      ['spices', 2, false],
      ['rice', 1, false],
      ['combo-offers', 0, true],
    ]);
    expect(data[0]?.children.map((c) => [c.slug, c.parentId])).toEqual([
      ['ground', id('spices')],
      ['whole', id('spices')],
    ]);
  });

  it('adds one at the end of its level, with a slug from the English name', async () => {
    const res = await call('post', '', { nameBn: 'আচার', nameEn: ' Mango & Pickles ' });
    expect(res.status).toBe(201);
    expect(res.body.data).toMatchObject({
      slug: 'mango-pickles',
      nameEn: 'Mango & Pickles',
      parentId: null,
      showInMenu: true,
      productCount: 0,
      children: [],
    });
    expect((await tree()).at(-1)?.slug).toBe('mango-pickles');
    // Same name at another level: allowed, with a free slug.
    const sub = await call('post', '', {
      nameBn: 'চাল',
      nameEn: 'Rice',
      parentId: id('spices'),
      imagePath: 'categories/2026/12/a.jpg',
    });
    expect(sub.body.data).toMatchObject({
      slug: 'rice-2',
      imageUrl: 'http://localhost:4100/uploads/categories/2026/12/a.jpg',
    });
  });

  it.each([
    ['no Bangla name', { nameBn: ' ' }, 400, 'nameBn'],
    ['Bangla text as the English name', { nameEn: 'আচার' }, 400, 'slug'],
    ['bad slug', { slug: 'Bad Slug' }, 400, 'slug'],
    ['image and icon', { imagePath: 'categories/a.jpg', icon: 'gift' }, 400, 'icon'],
    ['unknown icon', { icon: 'rocket' }, 400, 'icon'],
    ['image of another folder', { imagePath: 'products/a.jpg' }, 400, 'imagePath'],
    ['path out of the folder', { imagePath: 'categories/../a.jpg' }, 400, 'imagePath'],
    ['image that was not uploaded', { imagePath: 'categories/missing.jpg' }, 400, 'imagePath'],
    ['unknown parent', { parentId: 9999 }, 400, 'parentId'],
    ['same name at the same level', { nameEn: 'RICE' }, 409, null],
    ['slug in use', { slug: 'ground' }, 409, null],
  ])('refuses: %s', async (_name, change, status, field) => {
    const res = await call('post', '', { nameBn: 'নতুন', nameEn: 'New', ...change });
    expect(res.status).toBe(status);
    if (field) expect(res.body.error.details[0].path).toBe(field);
    expect(fakeDb.category.rows()).toHaveLength(5);
  });

  it('keeps two levels', async () => {
    const under = (parent: string) => ({ parentId: id(parent) });
    const third = await call('post', '', { nameBn: 'ক', nameEn: 'Third', ...under('ground') });
    expect(third.status).toBe(400);
    expect((await call('patch', at('spices'), under('rice'))).status).toBe(409);
    expect((await call('patch', at('rice'), under('rice'))).status).toBe(400);
    const moved = await call('patch', at('rice'), under('spices'));
    expect(moved.body.data).toMatchObject({ parentId: id('spices') });
    expect((await tree())[0]?.children.map((c) => c.slug)).toEqual(['ground', 'whole', 'rice']);
  });

  it('changes only what is sent; image and icon replace each other', async () => {
    const icon = await call('patch', at('rice'), { icon: 'wheat', showInMenu: true });
    expect(icon.body.data).toMatchObject({ nameEn: 'rice', icon: 'wheat', showInMenu: true });
    const image = await call('patch', at('rice'), { imagePath: 'categories/b.png' });
    expect(image.body.data).toMatchObject({ icon: null, imagePath: 'categories/b.png' });
    expect((await call('patch', at('rice'), { icon: 'gift' })).body.data.imageUrl).toBeNull();
    expect((await call('patch', at('rice'), {})).status).toBe(400);
    expect((await call('patch', '/9999', { nameEn: 'x' })).status).toBe(404);
    expect((await call('patch', at('rice'), { nameEn: 'Spices' })).status).toBe(409);
  });

  it('a new slug also changes the links of the shop; Combo offers keeps its slug', async () => {
    const settings = { tiles: [{ categorySlug: 'rice' }, { categorySlug: 'spices' }] };
    await fakeDb.homeSection.create({ data: { key: 'CATEGORIES', settings } });
    await fakeDb.heroSlide.create({ data: { linkUrl: '/category/rice?sort=new' } });
    expect((await call('patch', at('rice'), { slug: 'spices' })).status).toBe(409);
    expect((await call('patch', at('rice'), { slug: 'rice-dal' })).body.data.slug).toBe('rice-dal');
    expect(fakeDb.homeSection.rows()[0]?.settings).toEqual({
      tiles: [{ categorySlug: 'rice-dal' }, { categorySlug: 'spices' }],
    });
    expect(fakeDb.heroSlide.rows()[0]?.linkUrl).toBe('/category/rice-dal?sort=new');
    expect((await call('patch', at('combo-offers'), { slug: 'combos' })).status).toBe(409);
    expect((await call('patch', at('combo-offers'), { nameEn: 'Combos' })).status).toBe(200);
  });

  it('deletes only an empty category', async () => {
    const withChildren = await call('delete', at('spices'));
    expect([withChildren.status, withChildren.body.error.details]).toEqual([
      409,
      { subcategories: 2, products: 0 },
    ]);
    expect((await call('delete', at('ground'))).body.error.details.products).toBe(2);
    expect((await call('delete', at('combo-offers'))).status).toBe(409);
    expect((await call('delete', at('whole'))).status).toBe(204);
    expect((await call('delete', '/9999')).status).toBe(404);
    expect(id('whole')).toBeNaN();
  });

  it('orders one level; an incomplete list is refused', async () => {
    const order = (parentId: number | null, slugs: string[]) =>
      call('put', '/order', { parentId, ids: slugs.map(id) });
    const res = await order(null, ['rice', 'combo-offers', 'spices']);
    expect((res.body.data as AdminCategory[]).map((c) => c.slug)).toEqual([
      'rice',
      'combo-offers',
      'spices',
    ]);
    const sub = await order(id('spices'), ['whole', 'ground']);
    expect(sub.body.data[2].children[0].slug).toBe('whole');
    expect((await order(null, ['rice', 'spices'])).status).toBe(409);
    expect((await order(null, ['rice', 'spices', 'ground'])).status).toBe(409);
    expect((await order(null, ['rice', 'rice', 'spices'])).status).toBe(400);
  });
});

describe('links to a renamed category', () => {
  it('changes exact category links only', () => {
    expect(renameLink('category', '/category/rice#top', 'rice', 'dal')).toBe('/category/dal#top');
    for (const link of ['/category/rice-lentils', '/product/rice', 'https://x.com/category/rice']) {
      expect(renameLink('category', link, 'rice', 'dal')).toBe(link);
    }
    expect(
      renameInJson(
        'category',
        [{ links: [{ href: '/category/rice', labelEn: 'rice' }] }, 3, null],
        'rice',
        'x',
      ),
    ).toEqual([{ links: [{ href: '/category/x', labelEn: 'rice' }] }, 3, null]);
  });
});
