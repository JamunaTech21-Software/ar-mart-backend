import { describe, expect, it } from 'vitest';

import { CreateProductBody, UpdateProductBody } from './admin-product-form.schemas.js';
import { changedStock } from './admin-product-form.service.js';

const size = (over: object = {}) => ({
  labelBn: '২৫০ গ্রাম',
  labelEn: '250g',
  weightGrams: 250,
  sku: 'SKU-1',
  price: 180,
  compareAtPrice: 210,
  costPrice: 128.5,
  stock: 10,
  isDefault: true,
  ...over,
});
const paths = (body: object) =>
  CreateProductBody.safeParse({ nameBn: 'মরিচ', categoryId: 1, ...body }).error?.issues.map((i) =>
    i.path.join('.'),
  ) ?? [];

describe('changedStock', () => {
  it.each([
    ['not touched: sales stay', 7, 10, 10, 7],
    ['20 added while 3 were sold', 7, 10, 30, 27],
    ['5 removed while 3 were sold', 7, 10, 5, 2],
    ['never below zero', 1, 10, 0, 0],
  ])('%s', (_name, now, before, wanted, result) => {
    expect(changedStock(now, before, wanted)).toBe(result);
  });
});

describe('product form', () => {
  it('a draft needs only a Bangla name and a category', () => {
    expect(CreateProductBody.parse({ nameBn: ' মরিচ ', categoryId: 1 })).toMatchObject({
      nameBn: 'মরিচ',
      nameEn: '',
      status: 'DRAFT',
      sizes: [],
      images: [],
    });
    expect(paths({ nameBn: ' ' })).toEqual(['nameBn']);
  });

  it('tidies tags and empty texts', () => {
    const p = CreateProductBody.parse({
      nameBn: 'ম',
      categoryId: 1,
      tags: ['Spice', ' spice ', 'Red  Chili'],
      metaTitle: ' ',
    });
    expect(p.tags).toEqual(['spice', 'red chili']);
    expect(p.metaTitle).toBeNull();
  });

  it('reports the field that is wrong', () => {
    expect(paths({ sizes: [size()] })).toEqual([]);
    expect(paths({ sizes: [size({ isDefault: false })] })).toEqual(['sizes']);
    expect(paths({ sizes: [size(), size({ sku: 'sku-1', isDefault: false })] })).toEqual([
      'sizes.1.sku',
    ]);
    expect(paths({ sizes: [size({ compareAtPrice: 180 })] })).toEqual(['sizes.0.compareAtPrice']);
    expect(paths({ sizes: [size({ id: 4 })] })).toEqual(['sizes.0.stockBefore']);
    expect(paths({ sizes: [size({ price: 1.005, compareAtPrice: null })] })).toEqual([
      'sizes.0.price',
    ]);
    expect(paths({ sizes: [size({ sku: 'A B' })] })).toEqual(['sizes.0.sku']);
    expect(paths({ images: ['categories/a.jpg'] })).toEqual(['images.0']);
    expect(paths({ images: ['products/a.jpg', 'products/a.jpg'] })).toEqual(['images']);
    expect(paths({ slug: 'Not OK' })).toEqual(['slug']);
  });

  it('saving needs every field, so nothing is emptied by mistake', () => {
    const missing = UpdateProductBody.safeParse({ nameBn: 'ম', categoryId: 1 }).error?.issues ?? [];
    expect(missing.map((i) => i.path[0])).toEqual(
      expect.arrayContaining(['descriptionBn', 'images', 'sizes', 'tags', 'slug', 'updatedAt']),
    );
  });
});
