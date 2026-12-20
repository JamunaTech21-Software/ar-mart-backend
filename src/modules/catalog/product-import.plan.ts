import { toTaka } from '../../lib/money.js';
import { freeSlug, SLUG_PATTERN, slugify } from '../../lib/slug.js';
import { productFields, sizeFields, tidyTags } from './admin-product-form.schemas.js';
import { missingForPublish } from './admin-products.service.js';

/**
 * Reading an import file (plan.md P6-BE-05): rows and the catalogue go in, a list of changes and
 * errors comes out. Nothing here touches the database, so a check and a save see the same plan.
 */
export const COLUMNS = {
  sku: 'SKU',
  slug: 'Address',
  nameBn: 'Name (Bangla)',
  nameEn: 'Name (English)',
  category: 'Category',
  brand: 'Brand',
  tags: 'Tags',
  status: 'Status',
  labelBn: 'Size (Bangla)',
  labelEn: 'Size (English)',
  weightGrams: 'Weight (g)',
  price: 'Price',
  compareAtPrice: 'Compare-at price',
  costPrice: 'Cost',
  stock: 'Stock',
  stockBefore: 'Stock at export',
  lowStockThreshold: 'Low stock limit',
  isDefault: 'Default size',
} as const;
export type Column = keyof typeof COLUMNS;
export const COLUMN_KEYS = Object.keys(COLUMNS) as Column[];
export const MAX_ROWS = 2000;
const MAX_SIZES = 20;

export interface CatalogSize {
  id: number;
  sku: string;
  labelBn: string;
  labelEn: string;
  weightGrams: number | null;
  price: number;
  compareAtPrice: number | null;
  costPrice: number | null;
  stock: number;
  lowStockThreshold: number;
  sortOrder: number;
}
export interface CatalogProduct {
  id: number;
  slug: string;
  nameBn: string;
  nameEn: string;
  status: 'DRAFT' | 'PUBLISHED';
  updatedAt: Date;
  categoryId: number;
  brandId: number | null;
  defaultVariantId: number | null;
  tags: string[];
  hasImage: boolean;
  sizes: CatalogSize[];
}
export interface Catalog {
  products: CatalogProduct[];
  /** "Spices > Ground spices" per category id. */
  categories: { id: number; slug: string; path: string }[];
  brands: { id: number; name: string }[];
}

type ProductValues = Pick<
  CatalogProduct,
  'nameBn' | 'nameEn' | 'categoryId' | 'brandId' | 'tags' | 'status'
>;
type SizeValues = Omit<CatalogSize, 'id' | 'sku' | 'sortOrder' | 'stock'>;
export type NewSize = Omit<CatalogSize, 'id'>;

export interface ImportError {
  row: number;
  column: string | null;
  message: string;
}
export interface ImportChange {
  row: number;
  sku: string;
  product: string;
  isNewSize: boolean;
  fields: { column: string; from: string; to: string }[];
}
export interface ImportPlan {
  errors: ImportError[];
  changes: ImportChange[];
  unchanged: number;
  /** Products the file names, for finding out whether they changed after the check. */
  matched: CatalogProduct[];
  create: (Omit<ProductValues, 'status'> & {
    slug: string;
    defaultSku: string;
    sizes: NewSize[];
  })[];
  update: {
    product: CatalogProduct;
    values: Partial<ProductValues>;
    defaultSku: string | null;
    newSizes: NewSize[];
    /** `stock` is a difference, or the exact number when the file has no "Stock at export". */
    sizes: { id: number; values: Partial<SizeValues & { stock: number }> }[];
  }[];
}

interface Row {
  row: number;
  sku: string;
  slug: string | undefined;
  product: Partial<ProductValues>;
  size: Partial<SizeValues>;
  stock: number | undefined;
  stockBefore: number | undefined;
  isDefault: boolean | undefined;
}

const key = (s: string) => s.normalize('NFC').toLowerCase().replace(/\s+/g, ' ').trim();
const PRODUCT_COLUMN = {
  nameBn: 'nameBn',
  nameEn: 'nameEn',
  categoryId: 'category',
  brandId: 'brand',
  tags: 'tags',
  status: 'status',
} as const satisfies Record<keyof ProductValues, Column>;
const MONEY = new Set(['price', 'compareAtPrice', 'costPrice']);

/** "৳1,20,000.50" or "১২০" → a number; anything else → null. */
export function readNumber(text: string): number | null {
  const t = text.replace(/[০-৯]/g, (d) => String('০১২৩৪৫৬৭৮৯'.indexOf(d))).replace(/^৳\s*/, '');
  const plain = /^\d{1,3}(?:,\d{2,3})*,\d{3}(?:\.\d+)?$/.test(t) ? t.replaceAll(',', '') : t;
  return /^\d+(?:\.\d+)?$/.test(plain) ? Number(plain) : null;
}

const sameValue = (a: unknown, b: unknown) =>
  Array.isArray(a) && Array.isArray(b)
    ? [...(a as string[])].sort().join('\n') === [...(b as string[])].sort().join('\n')
    : a === b;

export function planImport(cells: string[][], catalog: Catalog): ImportPlan {
  const errors: ImportError[] = [];
  const fail = (row: number, column: Column | null, message: string) => {
    errors.push({ row, column: column && COLUMNS[column], message });
  };

  const categoryKey = (path: string) => key(path.replace(/\s*[>›/]\s*/g, ' > '));
  // Paths after slugs: "Rice" is the category with that name, whatever slug another one has.
  const categoryBy = new Map([
    ...catalog.categories.map((c) => [c.slug, c.id] as const),
    ...catalog.categories.map((c) => [categoryKey(c.path), c.id] as const),
  ]);
  const categoryPath = new Map(catalog.categories.map((c) => [c.id, c.path]));
  const brandBy = new Map(catalog.brands.map((b) => [key(b.name), b.id]));
  const brandName = new Map(catalog.brands.map((b) => [b.id, b.name]));
  const bySku = new Map(
    catalog.products.flatMap((p) =>
      p.sizes.map((size) => [size.sku.toLowerCase(), { product: p, size }] as const),
    ),
  );
  const bySlug = new Map(catalog.products.map((p) => [p.slug, p]));
  const byName = new Map(catalog.products.map((p) => [key(p.nameEn), p]));

  // ---- 1. Which column is which ----
  const header = cells[0] ?? [];
  const keyOf = new Map(COLUMN_KEYS.map((k) => [key(COLUMNS[k]), k]));
  const at = new Map<Column, number>();
  for (const [i, name] of header.entries()) {
    const column = keyOf.get(key(name));
    if (name === '') continue;
    if (!column) errors.push({ row: 1, column: name, message: 'this column is not known' });
    else if (at.has(column)) fail(1, column, 'this column appears twice');
    else at.set(column, i);
  }

  // ---- 2. Every cell on its own ----
  const read = (cell: string[], row: number): Row | null => {
    const text = (c: Column) => cell[at.get(c) ?? -1] ?? '';
    const checked = <T>(
      c: Column,
      schema: {
        safeParse: (v: unknown) => {
          success: boolean;
          data?: T;
          error?: { issues: { message: string }[] };
        };
      },
      value: unknown,
    ): T | undefined => {
      const result = schema.safeParse(value);
      if (!result.success) fail(row, c, result.error?.issues[0]?.message ?? 'is not valid');
      return result.data;
    };
    const words = (c: 'nameBn' | 'nameEn' | 'labelBn' | 'labelEn') => {
      const value = text(c);
      if (!value) return undefined;
      if (value.includes('??')) {
        fail(row, c, 'the letters were lost. In Excel save the file as CSV UTF-8');
        return undefined;
      }
      const schema = c === 'nameBn' || c === 'nameEn' ? productFields[c] : sizeFields[c];
      return checked<string>(c, schema, value);
    };
    /** "-" empties a value that may be empty. */
    const number = (
      c:
        | 'weightGrams'
        | 'price'
        | 'compareAtPrice'
        | 'costPrice'
        | 'stock'
        | 'stockBefore'
        | 'lowStockThreshold',
    ): number | null | undefined => {
      const value = text(c);
      if (!value) return undefined;
      const nullable = c === 'weightGrams' || c === 'compareAtPrice' || c === 'costPrice';
      if (value === '-' && nullable) return null;
      const n = readNumber(value);
      if (n === null) {
        fail(row, c, `"${value.slice(0, 40)}" is not a number`);
        return undefined;
      }
      const ok = checked<number | null | undefined>(c, sizeFields[c], n);
      return MONEY.has(c) && typeof ok === 'number' ? Math.round(ok * 100) : ok;
    };

    const sku = checked<string>('sku', sizeFields.sku, text('sku'));
    const product: Row['product'] = {};
    const size: Row['size'] = {};
    const put = <O extends object, K extends keyof O>(o: O, k: K, v: O[K] | undefined) => {
      if (v !== undefined) o[k] = v;
    };
    put(product, 'nameBn', words('nameBn'));
    put(product, 'nameEn', words('nameEn'));
    if (text('category')) {
      const id = categoryBy.get(categoryKey(text('category')));
      if (id === undefined) fail(row, 'category', `"${text('category')}" does not exist`);
      put(product, 'categoryId', id);
    }
    if (text('brand') === '-') product.brandId = null;
    else if (text('brand')) {
      const id = brandBy.get(key(text('brand')));
      if (id === undefined) {
        fail(row, 'brand', `"${text('brand')}" does not exist. Add it in the product form first`);
      }
      put(product, 'brandId', id);
    }
    if (text('tags') === '-') product.tags = [];
    else if (text('tags')) {
      put(product, 'tags', checked<string[]>('tags', productFields.tags, tidyTags([text('tags')])));
    }
    if (text('status')) {
      const status = text('status').toUpperCase();
      if (status === 'DRAFT' || status === 'PUBLISHED') product.status = status;
      else fail(row, 'status', 'write Draft or Published');
    }
    put(size, 'labelBn', words('labelBn'));
    put(size, 'labelEn', words('labelEn'));
    put(size, 'weightGrams', number('weightGrams'));
    put(size, 'price', number('price') ?? undefined);
    put(size, 'compareAtPrice', number('compareAtPrice'));
    put(size, 'costPrice', number('costPrice'));
    put(size, 'lowStockThreshold', number('lowStockThreshold') ?? undefined);

    let isDefault: boolean | undefined;
    if (text('isDefault')) {
      const answer = text('isDefault').toLowerCase();
      if (['yes', 'y', 'true', '1'].includes(answer)) isDefault = true;
      else if (['no', 'n', 'false', '0'].includes(answer)) isDefault = false;
      else fail(row, 'isDefault', 'write Yes or No');
    }
    const slug = text('slug') || undefined;
    if (slug !== undefined && !(SLUG_PATTERN.test(slug) && slug.length <= 200)) {
      fail(row, 'slug', 'use lower-case letters, digits and hyphens, e.g. chili-powder');
    }
    const stock = number('stock') ?? undefined;
    const stockBefore = number('stockBefore') ?? undefined;
    return sku === undefined
      ? null
      : { row, sku, slug, product, size, stock, stockBefore, isDefault };
  };

  const rows: Row[] = [];
  const seen = new Map<string, number>();
  if (at.has('sku')) {
    for (const [i, cell] of cells.entries()) {
      if (i === 0 || cell.every((c) => c === '')) continue;
      const row = read(cell, i + 1);
      if (!row) continue;
      const first = seen.get(row.sku.toLowerCase());
      if (first !== undefined) fail(row.row, 'sku', `is already in row ${String(first)}`);
      else {
        seen.set(row.sku.toLowerCase(), row.row);
        rows.push(row);
      }
    }
  } else fail(1, 'sku', 'this column is missing');

  // ---- 3. Rows that belong to one product ----
  const existing = new Map<CatalogProduct, Row[]>();
  const fresh = new Map<string, Row[]>();
  const push = <K>(map: Map<K, Row[]>, k: K, r: Row) => map.set(k, [...(map.get(k) ?? []), r]);
  for (const r of rows) {
    const found = bySku.get(r.sku.toLowerCase());
    const target = r.slug === undefined ? undefined : bySlug.get(r.slug);
    if (found) {
      if (r.slug !== undefined && r.slug !== found.product.slug) {
        fail(
          r.row,
          'slug',
          `this SKU belongs to "${found.product.slug}"; an import cannot change that`,
        );
      } else push(existing, found.product, r);
    } else if (target) push(existing, target, r);
    else if (r.slug !== undefined) push(fresh, r.slug, r);
    else if (r.product.nameEn === undefined) {
      fail(r.row, 'nameEn', 'a new SKU needs an English name or the address of its product');
    } else if (byName.has(key(r.product.nameEn))) {
      const slug = byName.get(key(r.product.nameEn))?.slug ?? '';
      fail(
        r.row,
        'slug',
        `there is already a product with this name; to add a size to it write ${slug}`,
      );
    } else push(fresh, ` ${key(r.product.nameEn)}`, r);
  }

  const show = (k: string, v: unknown): string => {
    if (v === null || v === undefined) return '';
    if (k === 'categoryId') return categoryPath.get(v as number) ?? '';
    if (k === 'brandId') return brandName.get(v as number) ?? '';
    if (k === 'status') return v === 'PUBLISHED' ? 'Published' : 'Draft';
    if (Array.isArray(v)) return (v as string[]).join(', ');
    return String(MONEY.has(k) ? toTaka(v as number) : (v as string | number));
  };

  /**
   * An export repeats the product on every row, so one edited row is enough: the value that differs
   * from the current one counts. Two different new values are an error.
   */
  const mergeProduct = (group: Row[], current: CatalogProduct | null) => {
    const values: Partial<ProductValues> = {};
    const from = new Map<keyof ProductValues, Row>();
    const take = (k: keyof ProductValues) => {
      for (const r of group) {
        const v = r.product[k];
        if (v === undefined || (current && sameValue(v, current[k]))) continue;
        const before = from.get(k);
        if (before && !sameValue(values[k], v)) {
          fail(
            r.row,
            PRODUCT_COLUMN[k],
            `is different from row ${String(before.row)} of the same product`,
          );
        } else if (!before) {
          Object.assign(values, { [k]: v });
          from.set(k, r);
        }
      }
    };
    (Object.keys(PRODUCT_COLUMN) as (keyof ProductValues)[]).forEach((k) => {
      take(k);
    });
    return { values, from };
  };

  const newSize = (r: Row, sortOrder: number): NewSize | null => {
    const { labelBn, labelEn } = r.size;
    if (labelBn === undefined) fail(r.row, 'labelBn', 'is needed for a new size');
    if (labelEn === undefined) fail(r.row, 'labelEn', 'is needed for a new size');
    if (labelBn === undefined || labelEn === undefined) return null;
    return {
      weightGrams: null,
      price: 0,
      compareAtPrice: null,
      costPrice: null,
      lowStockThreshold: 20,
      ...r.size,
      labelBn,
      labelEn,
      sku: r.sku,
      stock: r.stock ?? 0,
      sortOrder,
    };
  };
  const checkPrices = (row: number, s: { price: number; compareAtPrice: number | null }) => {
    if (s.compareAtPrice !== null && s.compareAtPrice <= s.price) {
      fail(row, 'compareAtPrice', 'must be higher than the price');
    }
  };
  const describe = (k: string, from: unknown, to: unknown) => ({
    column: COLUMNS[(PRODUCT_COLUMN as Record<string, Column>)[k] ?? (k as Column)],
    from: show(k, from),
    to: show(k, to),
  });

  const plan: ImportPlan = {
    errors,
    changes: [],
    unchanged: 0,
    matched: [...existing.keys()],
    create: [],
    update: [],
  };

  // ---- 4. Products that exist ----
  for (const [product, group] of existing) {
    const { values, from } = mergeProduct(group, product);
    const merged = { ...product, ...values };
    const sizes = new Map(product.sizes.map((s) => [s.sku.toLowerCase(), s]));
    const finalSizes = new Map<string, { id: number; price: number }>(
      product.sizes.map((s) => [s.sku.toLowerCase(), { id: s.id, price: s.price }]),
    );
    const update: ImportPlan['update'][number] = {
      product,
      values,
      defaultSku: null,
      newSizes: [],
      sizes: [],
    };
    const name = merged.nameEn || merged.nameBn;
    const fieldsOf = new Map<Row, ImportChange['fields']>(group.map((r) => [r, []]));
    for (const [k, r] of from) fieldsOf.get(r)?.push(describe(k, product[k], values[k]));

    const isCurrentDefault = (r: Row) =>
      product.defaultVariantId !== null &&
      sizes.get(r.sku.toLowerCase())?.id === product.defaultVariantId;
    const chosen = group.filter((r) => r.isDefault === true && !isCurrentDefault(r));
    for (const r of chosen.slice(1)) {
      fail(r.row, 'isDefault', `row ${String(chosen[0]?.row)} is already the new default size`);
    }
    if (chosen[0]) {
      update.defaultSku = chosen[0].sku;
      fieldsOf.get(chosen[0])?.push({ column: COLUMNS.isDefault, from: 'No', to: 'Yes' });
    } else {
      const removed = group.find((r) => r.isDefault === false && isCurrentDefault(r));
      if (removed)
        fail(removed.row, 'isDefault', 'write Yes for the size that becomes the default');
    }

    let nextOrder = Math.max(-1, ...product.sizes.map((s) => s.sortOrder)) + 1;
    for (const r of group) {
      const fields = fieldsOf.get(r) ?? [];
      const size = sizes.get(r.sku.toLowerCase());
      if (!size) {
        const added = newSize(r, nextOrder++);
        if (!added) continue;
        checkPrices(r.row, added);
        update.newSizes.push(added);
        finalSizes.set(r.sku.toLowerCase(), { id: -r.row, price: added.price });
        if (product.defaultVariantId === null && !update.defaultSku) update.defaultSku = r.sku;
        plan.changes.push({ row: r.row, sku: r.sku, product: name, isNewSize: true, fields });
        continue;
      }
      const changed: Partial<SizeValues & { stock: number }> = {};
      const compare = (k: keyof SizeValues) => {
        const v = r.size[k];
        if (v === undefined || v === size[k]) return;
        Object.assign(changed, { [k]: v });
        fields.push(describe(k, size[k], v));
      };
      (Object.keys(r.size) as (keyof SizeValues)[]).forEach((k) => {
        compare(k);
      });
      if (r.stock !== undefined) {
        // Units sold since the export are not lost: only the typed difference counts.
        const stock =
          r.stockBefore === undefined ? r.stock : Math.max(0, size.stock + r.stock - r.stockBefore);
        if (r.stock !== r.stockBefore && stock !== size.stock) {
          changed.stock = stock;
          fields.push(describe('stock', size.stock, stock));
        }
      }
      const after = { ...size, ...changed };
      if ('price' in changed || 'compareAtPrice' in changed) checkPrices(r.row, after);
      finalSizes.set(r.sku.toLowerCase(), { id: size.id, price: after.price });
      if (Object.keys(changed).length) update.sizes.push({ id: size.id, values: changed });
      if (fields.length) {
        plan.changes.push({ row: r.row, sku: size.sku, product: name, isNewSize: false, fields });
      } else plan.unchanged++;
    }
    if (finalSizes.size > MAX_SIZES) {
      fail(group[0]?.row ?? 1, null, `"${name}" would have more than ${String(MAX_SIZES)} sizes`);
    }

    const touched =
      Object.keys(values).length ||
      update.sizes.length ||
      update.newSizes.length ||
      update.defaultSku;
    if (!touched) continue;
    if (merged.status === 'PUBLISHED') {
      const variants = [...finalSizes.values()];
      const defaultVariantId =
        update.defaultSku === null
          ? product.defaultVariantId
          : (finalSizes.get(update.defaultSku.toLowerCase())?.id ?? null);
      const missing = missingForPublish({
        ...merged,
        images: product.hasImage ? [1] : [],
        variants,
        defaultVariantId,
      });
      if (missing.length) {
        const r = from.get('status') ?? group[0];
        const words = {
          nameBn: 'a Bangla name',
          nameEn: 'an English name',
          image: 'an image',
          price: 'a price',
        };
        fail(
          r?.row ?? 1,
          from.has('status') ? 'status' : missing[0] === 'price' ? 'price' : null,
          `"${name}" cannot be published without ${missing.map((m) => words[m]).join(' and ')}`,
        );
      }
    }
    plan.update.push(update);
  }

  // ---- 5. New products: always drafts, because they have no image yet ----
  const slugs = new Set(bySlug.keys());
  for (const k of fresh.keys()) if (!k.startsWith(' ')) slugs.add(k);
  for (const [k, group] of fresh) {
    const first = group[0];
    if (!first) continue;
    const { values } = mergeProduct(group, null);
    const { nameBn, categoryId } = values;
    if (
      nameBn === undefined &&
      !errors.some((e) => e.row === first.row && e.column === COLUMNS.nameBn)
    ) {
      fail(first.row, 'nameBn', 'is needed for a new product');
    }
    if (
      categoryId === undefined &&
      !errors.some((e) => e.row === first.row && e.column === COLUMNS.category)
    ) {
      fail(first.row, 'category', 'is needed for a new product');
    }
    let slug = k;
    if (k.startsWith(' ')) {
      const made = slugify(values.nameEn ?? '', 190);
      if (!made)
        fail(first.row, 'slug', 'the English name has no English letters; write an address');
      slug = freeSlug(made || 'product', slugs);
      slugs.add(slug);
    }
    const chosen = group.filter((r) => r.isDefault === true);
    for (const r of chosen.slice(1)) {
      fail(r.row, 'isDefault', `row ${String(chosen[0]?.row)} is already the default size`);
    }
    if (group.length > MAX_SIZES) {
      fail(first.row, null, `a product can have at most ${String(MAX_SIZES)} sizes`);
    }
    const sizes = group.flatMap((r, i) => {
      const size = newSize(r, i);
      if (size) checkPrices(r.row, size);
      return size ? [size] : [];
    });
    if (nameBn === undefined || categoryId === undefined) continue;
    plan.create.push({
      slug,
      nameBn,
      nameEn: values.nameEn ?? '',
      categoryId,
      brandId: values.brandId ?? null,
      tags: values.tags ?? [],
      defaultSku: (chosen[0] ?? first).sku,
      sizes,
    });
  }
  errors.sort((a, b) => a.row - b.row);
  plan.changes.sort((a, b) => a.row - b.row);
  return plan;
}
