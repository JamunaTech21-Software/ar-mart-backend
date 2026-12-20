import { describe, expect, it } from 'vitest';

import {
  type Catalog,
  COLUMNS,
  type Column,
  planImport,
  readNumber,
} from './product-import.plan.js';

const size = (id: number, sku: string, over: object = {}) => ({
  id,
  sku,
  labelBn: '২৫০ গ্রাম',
  labelEn: '250g',
  weightGrams: 250,
  price: 18000,
  compareAtPrice: 21000,
  costPrice: null,
  stock: 100,
  lowStockThreshold: 20,
  sortOrder: id,
  ...over,
});
const CATALOG: Catalog = {
  products: [
    {
      id: 1,
      slug: 'chili',
      nameBn: 'মরিচ',
      nameEn: 'Chili',
      status: 'PUBLISHED',
      updatedAt: new Date(0),
      categoryId: 2,
      brandId: 1,
      defaultVariantId: 1,
      tags: ['hot', 'spice'],
      hasImage: true,
      sizes: [size(1, 'C-250'), size(2, 'C-500', { compareAtPrice: null })],
    },
    {
      id: 2,
      slug: 'draft',
      nameBn: 'খ',
      nameEn: 'Draft',
      status: 'DRAFT',
      updatedAt: new Date(0),
      categoryId: 3,
      brandId: null,
      defaultVariantId: 3,
      tags: [],
      hasImage: false,
      sizes: [size(3, 'D-1')],
    },
  ],
  categories: [
    { id: 1, slug: 'spices', path: 'Spices' },
    { id: 2, slug: 'ground-spices', path: 'Spices > Ground spices' },
    { id: 3, slug: 'rice', path: 'Rice' },
  ],
  brands: [{ id: 1, name: 'AR Mart' }],
};
type Cells = Partial<Record<Column, string>>;
const plan = (...rows: Cells[]) => {
  const columns = [...new Set(rows.flatMap((r) => Object.keys(r) as Column[]))];
  return planImport(
    [columns.map((c) => COLUMNS[c]), ...rows.map((r) => columns.map((c) => r[c] ?? ''))],
    CATALOG,
  );
};
const errorsOf = (...rows: Cells[]) => plan(...rows).errors.map((e) => [e.row, e.column]);
const NEW: Cells = {
  sku: 'N-1',
  nameBn: 'হলুদ',
  nameEn: 'Turmeric',
  category: 'spices > ground SPICES',
  labelBn: '১',
  labelEn: '1',
};

describe('numbers', () => {
  it.each([
    ['180', 180],
    ['৳ 1,200.50', 1200.5],
    ['1,20,000', 120000],
    ['১২০', 120],
    ['1,5', null],
    ['-5', null],
    ['1e3', null],
    ['abc', null],
  ])('%s', (text, n) => {
    expect(readNumber(text)).toBe(n);
  });
});

describe('existing products', () => {
  it('only what differs is a change; empty cells change nothing; "-" empties', () => {
    const p = plan(
      { sku: 'c-250', nameEn: 'Chili', price: '190', compareAtPrice: '', tags: 'Spice, hot' },
      { sku: 'C-500', nameEn: 'Chili', price: '180' },
      { sku: 'D-1', compareAtPrice: '-', weightGrams: '-' },
    );
    expect(p.errors).toEqual([]);
    expect(p.unchanged).toBe(1);
    expect(p.changes.map((c) => [c.row, c.fields])).toEqual([
      [2, [{ column: 'Price', from: '180', to: '190' }]],
      [
        4,
        [
          { column: 'Weight (g)', from: '250', to: '' },
          { column: 'Compare-at price', from: '210', to: '' },
        ],
      ],
    ]);
    expect(p.update[0]?.sizes).toEqual([{ id: 1, values: { price: 19000 } }]);
  });

  it('stock: only the typed difference when the file knows the old number', () => {
    const stock = (stock: string, stockBefore?: string) =>
      plan({ sku: 'C-250', stock, ...(stockBefore ? { stockBefore } : {}) }).update[0]?.sizes[0]
        ?.values.stock;
    expect(stock('103', '103')).toBeUndefined(); // 3 sold since the export: nothing typed
    expect(stock('153', '103')).toBe(150);
    expect(stock('0', '103')).toBe(0);
    expect(stock('40')).toBe(40);
  });

  it('one edited row is enough for the product; two different values are an error', () => {
    const one = plan({ sku: 'C-250', nameEn: 'Chili' }, { sku: 'C-500', nameEn: 'Red Chili' });
    expect(one.update[0]?.values).toEqual({ nameEn: 'Red Chili' });
    expect(errorsOf({ sku: 'C-250', nameEn: 'A' }, { sku: 'C-500', nameEn: 'B' })).toEqual([
      [3, 'Name (English)'],
    ]);
  });

  it('default size moves with one Yes, also when the old row still says Yes', () => {
    const p = plan({ sku: 'C-250', isDefault: 'Yes' }, { sku: 'C-500', isDefault: 'yes' });
    expect([p.errors, p.update[0]?.defaultSku]).toEqual([[], 'C-500']);
    expect(errorsOf({ sku: 'C-250', isDefault: 'No' })).toEqual([[2, 'Default size']]);
  });

  it('a new SKU with the address adds a size', () => {
    const p = plan({ sku: 'C-1K', slug: 'chili', labelBn: '১ কেজি', labelEn: '1kg', price: '650' });
    expect(p.update[0]?.newSizes[0]).toMatchObject({ sku: 'C-1K', price: 65000, sortOrder: 3 });
    expect(p.changes[0]).toMatchObject({ isNewSize: true, product: 'Chili' });
  });

  it('a published product stays complete; publishing needs an image', () => {
    expect(errorsOf({ sku: 'C-250', price: '0', compareAtPrice: '-' })).toEqual([[2, 'Price']]);
    expect(errorsOf({ sku: 'D-1', status: 'published' })).toEqual([[2, 'Status']]);
    expect(plan({ sku: 'C-250', status: 'Draft' }).update[0]?.values).toEqual({ status: 'DRAFT' });
  });
});

describe('new products', () => {
  it('rows with the same name are one draft; the first size is the default', () => {
    const p = plan(
      { ...NEW, status: 'Published', price: '60', tags: 'a; B' },
      { ...NEW, sku: 'N-2', price: '140', isDefault: 'Yes', stock: '5', stockBefore: '9' },
      { ...NEW, sku: 'M-1', nameEn: 'Mace' },
    );
    expect(p.errors).toEqual([]);
    expect(p.create.map((c) => [c.slug, c.defaultSku, c.sizes.length, c.categoryId])).toEqual([
      ['turmeric', 'N-2', 2, 2],
      ['mace', 'M-1', 1, 2],
    ]);
    expect(p.create[0]).toMatchObject({ tags: ['a', 'b'], sizes: [{ stock: 0 }, { stock: 5 }] });
    expect(p.create[0]).not.toHaveProperty('status');
  });

  it('names what is missing', () => {
    expect(errorsOf({ sku: 'N-1', nameEn: 'New' })).toEqual([
      [2, 'Name (Bangla)'],
      [2, 'Category'],
      [2, 'Size (Bangla)'],
      [2, 'Size (English)'],
    ]);
    expect(errorsOf({ ...NEW, nameEn: '' })).toEqual([[2, 'Name (English)']]);
    expect(errorsOf({ ...NEW, nameEn: 'chili' })).toEqual([[2, 'Address']]); // would be a double
    expect(errorsOf({ ...NEW, nameEn: 'হলুদ' })).toEqual([[2, 'Address']]);
  });
});

describe('errors by row and column', () => {
  it.each<[string, Cells, string | null]>([
    ['number', { sku: 'C-250', price: 'abc' }, 'Price'],
    ['whole number', { sku: 'C-250', stock: '1.5' }, 'Stock'],
    ['decimals', { sku: 'C-250', price: '1.555' }, 'Price'],
    ['compare-at price', { sku: 'C-250', price: '300' }, 'Compare-at price'],
    ['category', { sku: 'C-250', category: 'Nope' }, 'Category'],
    ['brand', { sku: 'C-250', brand: 'Nope' }, 'Brand'],
    ['status', { sku: 'C-250', status: 'Live' }, 'Status'],
    ['yes or no', { sku: 'C-250', isDefault: 'maybe' }, 'Default size'],
    ['lost letters', { sku: 'C-250', nameBn: '???? ??' }, 'Name (Bangla)'],
    ['other address', { sku: 'C-250', slug: 'draft' }, 'Address'],
    ['no SKU', { sku: '', price: '1' }, 'SKU'],
  ])('%s', (_name, row, column) => {
    const p = plan({ sku: 'D-1' }, row);
    expect(p.errors.map((e) => [e.row, e.column])).toEqual([[3, column]]);
  });

  it('double SKU, unknown column, no SKU column', () => {
    expect(errorsOf({ sku: 'D-1' }, { sku: 'd-1' })).toEqual([[3, 'SKU']]);
    expect(
      planImport(
        [
          ['SKU', 'Prise'],
          ['D-1', '5'],
        ],
        CATALOG,
      ).errors,
    ).toMatchObject([{ row: 1, column: 'Prise' }]);
    expect(planImport([['Price'], ['5']], CATALOG).errors).toMatchObject([
      { row: 1, column: 'SKU' },
    ]);
  });
});
