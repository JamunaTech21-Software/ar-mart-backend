import type { z } from 'zod';

import { Prisma, type PrismaClient } from '../../generated/prisma/client.js';
import { AppError, ErrorCode, notFound } from '../../lib/http/errors.js';
import { toTaka } from '../../lib/money.js';
import { publicUrlFor } from '../uploads/storage.service.js';
import type {
  AdminProductRow,
  AdminProductsQuery,
  BulkProductsBody,
  BulkResult,
  Missing,
} from './admin-products.schemas.js';
import { loadCategoryTree } from './categories.service.js';
import { stockStatus } from './product-summary.js';
import { likeLiteral } from './products.repository.js';
import { subtreeIds } from './products.service.js';

/** The product table of the admin panel (PDF 15, plan.md P6-BE-02). One row per product. */
type Db = PrismaClient;
type Tx = Prisma.TransactionClient;

const crumb = { id: true, slug: true, nameBn: true, nameEn: true } as const;
const ROW_SELECT = {
  id: true,
  slug: true,
  nameBn: true,
  nameEn: true,
  status: true,
  updatedAt: true,
  defaultVariantId: true,
  category: { select: { ...crumb, parent: { select: crumb } } },
  images: { select: { path: true }, orderBy: [{ sortOrder: 'asc' }, { id: 'asc' }], take: 1 },
  variants: {
    orderBy: [{ sortOrder: 'asc' }, { id: 'asc' }],
    select: {
      id: true,
      sku: true,
      labelBn: true,
      labelEn: true,
      price: true,
      compareAtPrice: true,
      stock: true,
      lowStockThreshold: true,
    },
  },
} satisfies Prisma.ProductSelect;
type Row = Prisma.ProductGetPayload<{ select: typeof ROW_SELECT }>;

/** What a product still needs before the shop can show it (every product has a category). */
export function missingForPublish(
  p: Pick<Row, 'nameBn' | 'nameEn' | 'defaultVariantId'> & {
    images: unknown[];
    variants: { id: number; price: number }[];
  },
): Missing[] {
  const price = p.variants.find((v) => v.id === p.defaultVariantId)?.price ?? 0;
  return [
    ...(p.nameBn.trim() ? [] : ['nameBn' as const]),
    ...(p.nameEn.trim() ? [] : ['nameEn' as const]),
    ...(p.images.length ? [] : ['image' as const]),
    ...(price > 0 ? [] : ['price' as const]),
  ];
}

export function toRow(p: Row): AdminProductRow {
  const image = p.images[0];
  const isDefault = (v: { id: number }) => v.id === p.defaultVariantId;
  const sizes = [...p.variants].sort((a, b) => Number(isDefault(b)) - Number(isDefault(a)));
  return {
    id: p.id,
    slug: p.slug,
    nameBn: p.nameBn,
    nameEn: p.nameEn,
    imageUrl: image ? publicUrlFor(image.path) : null,
    category: p.category,
    status: p.status,
    sizes: sizes.map((v) => ({
      id: v.id,
      isDefault: isDefault(v),
      sku: v.sku,
      labelBn: v.labelBn,
      labelEn: v.labelEn,
      price: toTaka(v.price),
      compareAtPrice: v.compareAtPrice === null ? null : toTaka(v.compareAtPrice),
      stock: v.stock,
      stockStatus: stockStatus(v.stock, v.lowStockThreshold),
    })),
    missing: missingForPublish(p),
    updatedAt: p.updatedAt.toISOString(),
  };
}

/** The same limits as `stockStatus`, as database filters over every size of a product. */
function stockFilters(db: Pick<Db, 'productVariant'>) {
  const threshold = db.productVariant.fields.lowStockThreshold;
  return {
    LOW_STOCK: { variants: { some: { stock: { gt: 0, lte: threshold } } } },
    OUT_OF_STOCK: { variants: { some: { stock: { lte: 0 } } } },
    IN_STOCK: {
      variants: { some: {}, none: { OR: [{ stock: { lte: 0 } }, { stock: { lte: threshold } }] } },
    },
  } satisfies Record<string, Prisma.ProductWhereInput>;
}

/** The filters of the table, also used by the export. */
export async function productFilter(
  db: Db,
  query: Pick<z.output<typeof AdminProductsQuery>, 'q' | 'category' | 'stock' | 'status'>,
): Promise<Prisma.ProductWhereInput> {
  const words = [...new Set((query.q ?? '').split(/\s+/).filter(Boolean))].slice(0, 8);
  let categoryIds: number[] | null = null;
  if (query.category !== undefined) {
    const node = (await loadCategoryTree(db)).bySlug.get(query.category);
    if (!node) throw notFound('Category not found');
    categoryIds = subtreeIds(node);
  }
  return {
    ...(query.status ? { status: query.status } : {}),
    ...(categoryIds ? { categoryId: { in: categoryIds } } : {}),
    AND: [
      ...(query.stock ? [stockFilters(db)[query.stock]] : []),
      ...words.map(likeLiteral).map((w) => ({
        OR: [
          { nameEn: { contains: w } },
          { nameBn: { contains: w } },
          { variants: { some: { sku: { contains: w } } } },
        ],
      })),
    ],
  };
}

/** Newest first, so a product just added is on top. */
export async function listAdminProducts(db: Db, query: z.output<typeof AdminProductsQuery>) {
  const stock = stockFilters(db);
  const where = await productFilter(db, query);
  const [rows, total, products, lowStock, outOfStock] = await Promise.all([
    db.product.findMany({
      where,
      orderBy: { id: 'desc' },
      skip: (query.page - 1) * query.limit,
      take: query.limit,
      select: ROW_SELECT,
    }),
    db.product.count({ where }),
    db.product.count(),
    db.product.count({ where: stock.LOW_STOCK }),
    db.product.count({ where: stock.OUT_OF_STOCK }),
  ]);
  return { rows: rows.map(toRow), total, summary: { products, lowStock, outOfStock } };
}

/** Locks the products, so their images, price or existence cannot change during the action. */
async function locked(tx: Tx, ids: number[]): Promise<Row[]> {
  await tx.$queryRaw`SELECT id FROM products WHERE id IN (${Prisma.join(ids)}) ORDER BY id FOR UPDATE`;
  return tx.product.findMany({ where: { id: { in: ids } }, select: ROW_SELECT });
}

async function publish(tx: Tx, ids: number[], now: Date): Promise<void> {
  // "Newest" in the shop counts from the first time: hiding and showing again changes nothing.
  await tx.product.updateMany({
    where: { id: { in: ids }, publishedAt: null },
    data: { publishedAt: now },
  });
  await tx.product.updateMany({
    where: { id: { in: ids }, status: 'DRAFT' },
    data: { status: 'PUBLISHED' },
  });
}

const unpublish = (tx: Tx, ids: number[]) =>
  tx.product.updateMany({
    where: { id: { in: ids }, status: 'PUBLISHED' },
    data: { status: 'DRAFT' },
  });

export function setProductStatus(
  db: Db,
  id: number,
  status: 'DRAFT' | 'PUBLISHED',
  now = new Date(),
): Promise<AdminProductRow> {
  return db.$transaction(async (tx) => {
    const [row] = await locked(tx, [id]);
    if (!row) throw notFound('Product not found');
    if (status === 'DRAFT') {
      await unpublish(tx, [id]);
    } else {
      const missing = missingForPublish(row);
      if (missing.length) {
        throw new AppError(
          409,
          ErrorCode.PRODUCT_INCOMPLETE,
          'This product is not complete, so it cannot be published yet',
          { missing },
        );
      }
      await publish(tx, [id], now);
    }
    return toRow(await tx.product.findUniqueOrThrow({ where: { id }, select: ROW_SELECT }));
  });
}

/**
 * Deletes products with their sizes, gallery, reviews, and places in carts, wishlists, flash sales
 * and coupons. Orders keep their own copy of name, price, SKU and image; image files stay for them.
 * Sizes are locked before products, like placing an order does, so the two cannot block each other.
 */
async function remove(tx: Tx, ids: number[]): Promise<Row[]> {
  await tx.$queryRaw`SELECT id FROM product_variants WHERE productId IN (${Prisma.join(ids)}) ORDER BY id FOR UPDATE`;
  const rows = await locked(tx, ids);
  await tx.product.deleteMany({ where: { id: { in: ids } } });
  return rows;
}

export async function deleteProduct(db: Db, id: number): Promise<void> {
  const rows = await db.$transaction((tx) => remove(tx, [id]));
  if (!rows.length) throw notFound('Product not found');
}

/** Does what is possible and reports the rest, so one draft does not stop the other 20. */
export function bulkProducts(
  db: Db,
  { ids, action }: z.output<typeof BulkProductsBody>,
  now = new Date(),
): Promise<BulkResult> {
  return db.$transaction(async (tx) => {
    const rows = action === 'delete' ? await remove(tx, ids) : await locked(tx, ids);
    const byId = new Map(rows.map((r) => [r.id, r]));
    const result: BulkResult = { done: [], failed: [] };
    for (const id of ids) {
      const row = byId.get(id);
      const missing = row && action === 'publish' ? missingForPublish(row) : [];
      if (row && !missing.length) result.done.push(id);
      else {
        const reason = row ? 'INCOMPLETE' : 'NOT_FOUND';
        result.failed.push({ id, nameEn: row?.nameEn ?? null, reason, missing });
      }
    }
    if (result.done.length) {
      if (action === 'publish') await publish(tx, result.done, now);
      if (action === 'unpublish') await unpublish(tx, result.done);
    }
    return result;
  });
}
