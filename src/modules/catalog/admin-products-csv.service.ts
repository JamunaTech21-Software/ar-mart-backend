import { createHash } from 'node:crypto';

import type { z } from 'zod';

import { Prisma, type PrismaClient } from '../../generated/prisma/client.js';
import { CsvError, decodeCsv, parseCsv, toCsv } from '../../lib/csv.js';
import { conflict, validationError } from '../../lib/http/errors.js';
import { toTaka } from '../../lib/money.js';
import { retryable } from './admin-product-form.service.js';
import type { ImportReportSchema, ProductExportQuery } from './admin-products-csv.schemas.js';
import { productFilter } from './admin-products.service.js';
import {
  type Catalog,
  type CatalogProduct,
  COLUMN_KEYS,
  type Column,
  COLUMNS,
  type ImportPlan,
  MAX_ROWS,
  planImport,
} from './product-import.plan.js';

/** Products as a CSV file (PDF 15 "Import / Export", plan.md P6-BE-05). One row per size. */
type Db = PrismaClient;
type Tx = Prisma.TransactionClient;

async function loadCatalog(db: Db | Tx, where: Prisma.ProductWhereInput = {}): Promise<Catalog> {
  const rows = await db.product.findMany({
    where,
    orderBy: { id: 'desc' },
    select: {
      id: true,
      slug: true,
      nameBn: true,
      nameEn: true,
      status: true,
      updatedAt: true,
      categoryId: true,
      brandId: true,
      defaultVariantId: true,
      tags: { select: { tag: { select: { name: true } } } },
      images: { select: { id: true }, take: 1 },
      variants: {
        orderBy: [{ sortOrder: 'asc' }, { id: 'asc' }],
        omit: { productId: true, createdAt: true, updatedAt: true },
      },
    },
  });
  const categories = await db.category.findMany({
    select: { id: true, slug: true, nameEn: true, parent: { select: { nameEn: true } } },
  });
  const brands = await db.brand.findMany({ select: { id: true, name: true } });
  return {
    products: rows.map(({ tags, images, variants, ...p }) => ({
      ...p,
      tags: tags.map((t) => t.tag.name).sort(),
      hasImage: images.length > 0,
      sizes: variants,
    })),
    categories: categories.map((c) => ({
      id: c.id,
      slug: c.slug,
      path: c.parent ? `${c.parent.nameEn} > ${c.nameEn}` : c.nameEn,
    })),
    brands,
  };
}

const HEADER = COLUMN_KEYS.map((k) => COLUMNS[k]);
export const exampleCsv = (): string => toCsv([HEADER]);

/** Draft products without a size have no SKU, so they are not in the file. */
export async function exportProducts(
  db: Db,
  query: z.output<typeof ProductExportQuery>,
): Promise<string> {
  const { products, categories, brands } = await loadCatalog(db, await productFilter(db, query));
  const category = new Map(categories.map((c) => [c.id, c.path]));
  const brand = new Map(brands.map((b) => [b.id, b.name]));
  const taka = (poisha: number | null) => (poisha === null ? null : toTaka(poisha));
  const line = (p: CatalogProduct, s: CatalogProduct['sizes'][number]) => {
    const value: Record<Column, string | number | null> = {
      sku: s.sku,
      slug: p.slug,
      nameBn: p.nameBn,
      nameEn: p.nameEn,
      category: category.get(p.categoryId) ?? null,
      brand: p.brandId === null ? null : (brand.get(p.brandId) ?? null),
      tags: p.tags.join(', '),
      status: p.status === 'PUBLISHED' ? 'Published' : 'Draft',
      labelBn: s.labelBn,
      labelEn: s.labelEn,
      weightGrams: s.weightGrams,
      price: taka(s.price),
      compareAtPrice: taka(s.compareAtPrice),
      costPrice: taka(s.costPrice),
      stock: s.stock,
      stockBefore: s.stock,
      lowStockThreshold: s.lowStockThreshold,
      isDefault: s.id === p.defaultVariantId ? 'Yes' : 'No',
    };
    return COLUMN_KEYS.map((k) => value[k]);
  };
  return toCsv([HEADER, ...products.flatMap((p) => p.sizes.map((s) => line(p, s)))]);
}

function readFile(data: Buffer): string[][] {
  const fail = (message: string) => validationError([{ location: 'body', path: 'file', message }]);
  try {
    const cells = parseCsv(decodeCsv(data));
    const filled = cells.slice(1).filter((r) => r.some((c) => c !== '')).length;
    if (!filled) throw fail('The file has no products');
    if (filled > MAX_ROWS) throw fail(`The file has more than ${String(MAX_ROWS)} rows`);
    return cells;
  } catch (e) {
    throw e instanceof CsvError ? fail(e.message) : e;
  }
}

/**
 * Stands for "this file, checked against these products as they are now". A save needs it, so
 * nobody saves what they have not seen, and a double click cannot add the same stock twice.
 */
function tokenOf(data: Buffer, plan: ImportPlan): string {
  const hash = createHash('sha256').update(data);
  const seen = plan.matched.map((p) => `${String(p.id)}:${p.updatedAt.toISOString()}`).sort();
  return hash.update(seen.join()).digest('base64url');
}

export async function checkImport(
  db: Db,
  data: Buffer,
): Promise<z.infer<typeof ImportReportSchema>> {
  const plan = planImport(readFile(data), await loadCatalog(db));
  const nothing = !plan.create.length && !plan.update.length;
  return {
    newProducts: plan.create.map((p) => ({
      slug: p.slug,
      nameBn: p.nameBn,
      nameEn: p.nameEn,
      skus: p.sizes.map((s) => s.sku),
    })),
    changes: plan.changes,
    unchangedRows: plan.unchanged,
    errors: plan.errors,
    token: plan.errors.length || nothing ? null : tokenOf(data, plan),
  };
}

const chunks = <T>(items: T[], size = 500): T[][] =>
  Array.from({ length: Math.ceil(items.length / size) }, (_, i) =>
    items.slice(i * size, (i + 1) * size),
  );

async function setDefaults(tx: Tx, skus: string[]): Promise<void> {
  for (const part of chunks(skus)) {
    await tx.$executeRaw`UPDATE products p JOIN product_variants v ON v.productId = p.id
      SET p.defaultVariantId = v.id WHERE v.sku IN (${Prisma.join(part)})`;
  }
}

async function save(tx: Tx, plan: ImportPlan, now: Date): Promise<void> {
  const tagNames = new Set([
    ...plan.create.flatMap((p) => p.tags),
    ...plan.update.flatMap((u) => u.values.tags ?? []),
  ]);
  await tx.tag.createMany({ data: [...tagNames].map((name) => ({ name })), skipDuplicates: true });
  const tags = await tx.tag.findMany({ where: { name: { in: [...tagNames] } } });
  const fold = (s: string) => s.normalize('NFD').replace(/\p{M}/gu, '');
  const tagIds = (names: string[]) => [
    ...new Set(
      names.flatMap((n) => {
        // The database treats "café" and "cafe" as one tag.
        const tag = tags.find((t) => t.name === n) ?? tags.find((t) => fold(t.name) === fold(n));
        return tag ? [tag.id] : [];
      }),
    ),
  ];
  const productTags: Prisma.ProductTagCreateManyInput[] = [];
  const sizes: Prisma.ProductVariantCreateManyInput[] = [];

  for (const part of chunks(plan.create)) {
    await tx.product.createMany({
      data: part.map(({ slug, nameBn, nameEn, categoryId, brandId }) => ({
        slug,
        nameBn,
        nameEn,
        categoryId,
        brandId,
      })),
    });
    const ids = new Map(
      (
        await tx.product.findMany({
          where: { slug: { in: part.map((p) => p.slug) } },
          select: { id: true, slug: true },
        })
      ).map((p) => [p.slug, p.id]),
    );
    for (const p of part) {
      const productId = ids.get(p.slug);
      if (productId === undefined) throw new Error(`Imported product ${p.slug} not found`);
      sizes.push(...p.sizes.map((s) => ({ ...s, productId })));
      productTags.push(...tagIds(p.tags).map((tagId) => ({ productId, tagId })));
    }
  }

  for (const { product, values, newSizes, sizes: changed } of plan.update) {
    const { tags: names, ...data } = values;
    await tx.product.update({
      where: { id: product.id },
      data: {
        ...data,
        ...(data.status === 'PUBLISHED' && product.status === 'DRAFT'
          ? { publishedAt: await firstPublished(tx, product.id, now) }
          : {}),
        updatedAt: new Date(Math.max(now.getTime(), product.updatedAt.getTime() + 1)),
      },
    });
    if (names) {
      await tx.productTag.deleteMany({ where: { productId: product.id } });
      productTags.push(...tagIds(names).map((tagId) => ({ productId: product.id, tagId })));
    }
    sizes.push(...newSizes.map((s) => ({ ...s, productId: product.id })));
    for (const s of changed)
      await tx.productVariant.update({ where: { id: s.id }, data: s.values });
  }

  for (const part of chunks(sizes)) await tx.productVariant.createMany({ data: part });
  for (const part of chunks(productTags)) await tx.productTag.createMany({ data: part });
  await setDefaults(tx, [
    ...plan.create.map((p) => p.defaultSku),
    ...plan.update.flatMap((u) => (u.defaultSku === null ? [] : [u.defaultSku])),
  ]);
}

const firstPublished = async (tx: Tx, id: number, now: Date) =>
  (await tx.product.findUniqueOrThrow({ where: { id }, select: { publishedAt: true } }))
    .publishedAt ?? now;

/** Saves the whole file or nothing. */
export async function runImport(db: Db, data: Buffer, token: string, now = new Date()) {
  const cells = readFile(data);
  const ids = planImport(cells, await loadCatalog(db)).matched.map((p) => p.id);
  return retryable(
    db.$transaction(
      async (tx) => {
        if (ids.length) {
          // Sizes before products, like placing an order does, so the two cannot block each other.
          const list = Prisma.join(ids);
          await tx.$queryRaw`SELECT id FROM product_variants WHERE productId IN (${list}) ORDER BY id FOR UPDATE`;
          await tx.$queryRaw`SELECT id FROM products WHERE id IN (${list}) ORDER BY id FOR UPDATE`;
        }
        const plan = planImport(cells, await loadCatalog(tx));
        if (plan.errors.length || tokenOf(data, plan) !== token) {
          throw conflict('The products have changed since the check. Check the file again');
        }
        await save(tx, plan, now);
        return {
          newProducts: plan.create.length,
          changedProducts: plan.update.length,
          changedRows: plan.changes.length,
          unchangedRows: plan.unchanged,
        };
      },
      { timeout: 60_000, maxWait: 10_000 },
    ),
  );
}
