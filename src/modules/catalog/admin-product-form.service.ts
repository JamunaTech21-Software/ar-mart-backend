import type { z } from 'zod';

import type { Prisma, PrismaClient, ProductVariant } from '../../generated/prisma/client.js';
import {
  AppError,
  conflict,
  ErrorCode,
  type FieldIssue,
  notFound,
  validationError,
} from '../../lib/http/errors.js';
import { toTaka } from '../../lib/money.js';
import { cleanRichText, showRichText } from '../../lib/rich-text.js';
import { freeSlug, slugify } from '../../lib/slug.js';
import { fileExists, publicUrlFor } from '../uploads/storage.service.js';
import type {
  ProductForm,
  ProductInput,
  SizeInput,
  UpdateProductBody,
} from './admin-product-form.schemas.js';
import { missingForPublish } from './admin-products.service.js';
import type { ProductDetail } from './product-detail.schemas.js';
import { productDetail } from './product-detail.service.js';
import { likeLiteral } from './products.repository.js';
import { renameShopLinks } from './shop-links.js';

/** Add / edit product (PDF 16, plan.md P6-BE-03 and 04): the whole form is saved in one step. */
type Db = PrismaClient;
type Tx = Prisma.TransactionClient;

const FORM_INCLUDE = {
  images: { orderBy: [{ sortOrder: 'asc' }, { id: 'asc' }] },
  variants: { orderBy: [{ sortOrder: 'asc' }, { id: 'asc' }] },
  tags: { select: { tag: { select: { name: true } } } },
} satisfies Prisma.ProductInclude;

export async function getProductForm(db: Db | Tx, id: number): Promise<ProductForm> {
  const p = await db.product.findUnique({ where: { id }, include: FORM_INCLUDE });
  if (!p) throw notFound('Product not found');
  return {
    id: p.id,
    slug: p.slug,
    nameBn: p.nameBn,
    nameEn: p.nameEn,
    shortDescriptionBn: p.shortDescriptionBn,
    shortDescriptionEn: p.shortDescriptionEn,
    descriptionBn: showRichText(p.descriptionBn),
    descriptionEn: showRichText(p.descriptionEn),
    usageBn: showRichText(p.usageBn),
    usageEn: showRichText(p.usageEn),
    categoryId: p.categoryId,
    brandId: p.brandId,
    tags: p.tags.map((t) => t.tag.name).sort(),
    status: p.status,
    showOnHomepage: p.showOnHomepage,
    allowPreorder: p.allowPreorder,
    badges: {
      newArrival: p.isNewArrival,
      bestSeller: p.isBestSeller,
      hotDeal: p.isHotDeal,
      pureNatural: p.isPureNatural,
    },
    metaTitle: p.metaTitle,
    metaDescription: p.metaDescription,
    images: p.images.map((i) => ({ path: i.path, url: publicUrlFor(i.path) })),
    sizes: p.variants.map((v) => ({
      id: v.id,
      labelBn: v.labelBn,
      labelEn: v.labelEn,
      weightGrams: v.weightGrams,
      sku: v.sku,
      price: toTaka(v.price),
      compareAtPrice: v.compareAtPrice === null ? null : toTaka(v.compareAtPrice),
      costPrice: v.costPrice === null ? null : toTaka(v.costPrice),
      stock: v.stock,
      lowStockThreshold: v.lowStockThreshold,
      isDefault: v.id === p.defaultVariantId,
    })),
    missing: missingForPublish(p),
    publishedAt: p.publishedAt?.toISOString() ?? null,
    updatedAt: p.updatedAt.toISOString(),
  };
}

const issue = (path: string, message: string): FieldIssue => ({ location: 'body', path, message });
const poisha = (taka: number) => Math.round(taka * 100);

/** The new stock: only the difference the person typed is applied to what is there now. */
export const changedStock = (now: number, before: number, wanted: number): number =>
  wanted === before ? now : Math.max(0, now + wanted - before);

const sizeData = (s: SizeInput, sortOrder: number) => ({
  labelBn: s.labelBn,
  labelEn: s.labelEn,
  weightGrams: s.weightGrams,
  sku: s.sku,
  price: poisha(s.price),
  compareAtPrice: s.compareAtPrice === null ? null : poisha(s.compareAtPrice),
  costPrice: s.costPrice === null ? null : poisha(s.costPrice),
  lowStockThreshold: s.lowStockThreshold,
  sortOrder,
});

const RICH = ['descriptionBn', 'descriptionEn', 'usageBn', 'usageEn'] as const;
/** The columns are TEXT: 65,535 bytes, and a Bangla letter takes three. */
const MAX_TEXT_BYTES = 65_000;

/** Everything that must be right before saving; all problems are reported together. */
async function check(
  tx: Tx,
  input: ProductInput,
  current: { id: number; slug: string; images: string[]; sizes: ProductVariant[] } | null,
) {
  const issues: FieldIssue[] = [];
  const not = current ? { id: { not: current.id } } : {};

  let slug = input.slug;
  if (slug === undefined) {
    const made = slugify(input.nameEn, 190);
    if (made) {
      const taken = await tx.product.findMany({
        where: { slug: { startsWith: made } },
        select: { slug: true },
      });
      slug = freeSlug(made, new Set(taken.map((t) => t.slug)));
    } else issues.push(issue('slug', 'enter an English name or a slug'));
  } else if (slug !== current?.slug && (await tx.product.count({ where: { slug, ...not } }))) {
    issues.push(issue('slug', 'is already used by another product'));
  }

  if (!(await tx.category.count({ where: { id: input.categoryId } }))) {
    issues.push(issue('categoryId', 'this category does not exist'));
  }
  if (input.brandId !== null && !(await tx.brand.count({ where: { id: input.brandId } }))) {
    issues.push(issue('brandId', 'this brand does not exist'));
  }

  for (const [i, path] of input.images.entries()) {
    if (!current?.images.includes(path) && !(await fileExists(path))) {
      issues.push(issue(`images.${String(i)}`, 'this image does not exist; upload it again'));
    }
  }

  const known = new Set(current?.sizes.map((s) => s.id));
  const taken = await tx.productVariant.findMany({
    where: {
      sku: { in: input.sizes.map((s) => s.sku) },
      ...(current ? { productId: { not: current.id } } : {}),
    },
    select: { sku: true, product: { select: { nameEn: true, nameBn: true } } },
  });
  const usedBy = new Map(taken.map((t) => [t.sku.toLowerCase(), t.product]));
  for (const [i, s] of input.sizes.entries()) {
    const other = usedBy.get(s.sku.toLowerCase());
    if (other) {
      issues.push(issue(`sizes.${String(i)}.sku`, `is used by ${other.nameEn || other.nameBn}`));
    }
    if (s.id !== null && !known.has(s.id)) {
      issues.push(issue(`sizes.${String(i)}.id`, 'this size does not belong to the product'));
    }
  }

  const texts = {
    descriptionBn: null,
    descriptionEn: null,
    usageBn: null,
    usageEn: null,
  } as Record<(typeof RICH)[number], string | null>;
  for (const key of RICH) {
    const html = input[key];
    texts[key] = html === null ? null : cleanRichText(html);
    if (Buffer.byteLength(texts[key] ?? '') > MAX_TEXT_BYTES)
      issues.push(issue(key, 'is too long'));
  }

  if (slug === undefined || issues.length) throw validationError(issues);
  return { slug, texts };
}

function requireComplete(input: ProductInput): void {
  if (input.status !== 'PUBLISHED') return;
  const sizes = input.sizes.map((s, id) => ({ id, price: s.price, isDefault: s.isDefault }));
  const missing = missingForPublish({
    nameBn: input.nameBn,
    nameEn: input.nameEn,
    images: input.images,
    variants: sizes,
    defaultVariantId: sizes.find((s) => s.isDefault)?.id ?? null,
  });
  if (missing.length) {
    throw new AppError(
      409,
      ErrorCode.PRODUCT_INCOMPLETE,
      'This product is not complete. Save it as a draft, or add what is missing',
      { missing },
    );
  }
}

const productData = (input: ProductInput, { slug, texts }: Awaited<ReturnType<typeof check>>) => ({
  slug,
  ...texts,
  nameBn: input.nameBn,
  nameEn: input.nameEn,
  shortDescriptionBn: input.shortDescriptionBn,
  shortDescriptionEn: input.shortDescriptionEn,
  categoryId: input.categoryId,
  brandId: input.brandId,
  status: input.status,
  showOnHomepage: input.showOnHomepage,
  allowPreorder: input.allowPreorder,
  isNewArrival: input.badges.newArrival,
  isBestSeller: input.badges.bestSeller,
  isHotDeal: input.badges.hotDeal,
  isPureNatural: input.badges.pureNatural,
  metaTitle: input.metaTitle,
  metaDescription: input.metaDescription,
});

async function saveTags(tx: Tx, productId: number, names: string[]): Promise<void> {
  await tx.tag.createMany({ data: names.map((name) => ({ name })), skipDuplicates: true });
  const tags = await tx.tag.findMany({ where: { name: { in: names } }, select: { id: true } });
  await tx.productTag.deleteMany({ where: { productId } });
  await tx.productTag.createMany({ data: tags.map((t) => ({ productId, tagId: t.id })) });
}

const saveImages = (tx: Tx, productId: number, paths: string[]) =>
  tx.productImage.createMany({
    data: paths.map((path, sortOrder) => ({ productId, path, sortOrder })),
  });

/** Returns the id of the default size. `current` sizes are locked by the caller. */
async function saveSizes(
  tx: Tx,
  productId: number,
  current: ProductVariant[],
  sizes: SizeInput[],
): Promise<number | null> {
  const before = new Map(current.map((v) => [v.id, v]));
  const kept = new Set(sizes.map((s) => s.id));
  await tx.productVariant.deleteMany({
    where: { id: { in: current.filter((v) => !kept.has(v.id)).map((v) => v.id) } },
  });
  // SKUs may move between sizes of the product: free the changed ones first (they are unique).
  for (const s of sizes) {
    const old = s.id === null ? undefined : before.get(s.id);
    if (old && old.sku !== s.sku) {
      await tx.productVariant.update({
        where: { id: old.id },
        data: { sku: `~${String(old.id)}` },
      });
    }
  }
  let defaultId: number | null = null;
  for (const [i, s] of sizes.entries()) {
    const old = s.id === null ? undefined : before.get(s.id);
    const data = sizeData(s, i);
    const row = old
      ? await tx.productVariant.update({
          where: { id: old.id },
          data: { ...data, stock: changedStock(old.stock, s.stockBefore ?? old.stock, s.stock) },
        })
      : await tx.productVariant.create({ data: { ...data, stock: s.stock, productId } });
    if (s.isDefault) defaultId = row.id;
  }
  return defaultId;
}

/** Things that can change between the checks and the write, because someone else saves too. */
const RACES: Record<string, string> = {
  P2002: 'Someone saved the same SKU or address at this moment. Please save again',
  P2003: 'The category or brand was deleted at this moment. Choose another one',
  P2034: 'Someone else was saving at this moment. Please save again',
};
export async function retryable<T>(work: Promise<T>): Promise<T> {
  try {
    return await work;
  } catch (e) {
    const code = (e as { code?: unknown } | null)?.code;
    const message = typeof code === 'string' ? RACES[code] : undefined;
    throw message === undefined ? e : conflict(message);
  }
}

export function createProduct(db: Db, input: ProductInput, now = new Date()): Promise<ProductForm> {
  requireComplete(input);
  return retryable(
    db.$transaction(async (tx) => {
      const checked = await check(tx, input, null);
      const { id } = await tx.product.create({
        data: {
          ...productData(input, checked),
          publishedAt: input.status === 'PUBLISHED' ? now : null,
        },
        select: { id: true },
      });
      await saveImages(tx, id, input.images);
      await saveTags(tx, id, input.tags);
      const defaultVariantId = await saveSizes(tx, id, [], input.sizes);
      await tx.product.update({ where: { id }, data: { defaultVariantId } });
      return getProductForm(tx, id);
    }),
  );
}

export function updateProduct(
  db: Db,
  id: number,
  { updatedAt, ...input }: z.output<typeof UpdateProductBody>,
  now = new Date(),
): Promise<ProductForm> {
  return retryable(
    db.$transaction(async (tx) => {
      // Sizes before the product, like placing an order does, so the two cannot block each other.
      await tx.$queryRaw`SELECT id FROM product_variants WHERE productId = ${id} ORDER BY id FOR UPDATE`;
      await tx.$queryRaw`SELECT id FROM products WHERE id = ${id} FOR UPDATE`;
      const before = await tx.product.findUnique({ where: { id }, include: FORM_INCLUDE });
      if (!before) throw notFound('Product not found');
      if (before.updatedAt.getTime() !== new Date(updatedAt).getTime()) {
        throw conflict(
          'Someone else has changed this product. Reload it, then make your changes again',
        );
      }
      requireComplete(input);
      const images = before.images.map((i) => i.path);
      const checked = await check(tx, input, {
        id,
        slug: before.slug,
        images,
        sizes: before.variants,
      });
      if (checked.slug !== before.slug) {
        await renameShopLinks(tx, 'product', before.slug, checked.slug);
      }
      if (images.join() !== input.images.join()) {
        await tx.productImage.deleteMany({ where: { productId: id } });
        await saveImages(tx, id, input.images);
      }
      await saveTags(tx, id, input.tags);
      const defaultVariantId = await saveSizes(tx, id, before.variants, input.sizes);
      await tx.product.update({
        where: { id },
        data: {
          ...productData(input, checked),
          defaultVariantId,
          publishedAt: before.publishedAt ?? (input.status === 'PUBLISHED' ? now : null),
          // Always a new value, so the next save of an old form is noticed.
          updatedAt: new Date(Math.max(now.getTime(), before.updatedAt.getTime() + 1)),
        },
      });
      return getProductForm(tx, id);
    }),
  );
}

/** The product page as shoppers would see it, also for a draft (it needs a default size). */
export async function previewProduct(db: Db, id: number, now = new Date()): Promise<ProductDetail> {
  const p = await db.product.findUnique({ where: { id }, select: { defaultVariantId: true } });
  if (!p) throw notFound('Product not found');
  if (p.defaultVariantId === null) {
    throw new AppError(409, ErrorCode.PRODUCT_INCOMPLETE, 'Add a size with a price first', {
      missing: ['price'],
    });
  }
  return productDetail(db, { id }, now);
}

const BRAND = { id: true, name: true, slug: true } as const;
export const listBrands = (db: Pick<Db, 'brand'>) =>
  db.brand.findMany({ orderBy: { name: 'asc' }, select: BRAND });

export async function createBrand(db: Pick<Db, 'brand'>, name: string) {
  const all = await listBrands(db);
  const slug = freeSlug(slugify(name) || 'brand', new Set(all.map((b) => b.slug)));
  try {
    return await db.brand.create({ data: { name, slug }, select: BRAND });
  } catch (e) {
    if ((e as { code?: unknown } | null)?.code === 'P2002') {
      throw conflict('This brand already exists');
    }
    throw e;
  }
}

/** Suggestions while typing a tag: the most used first. */
export async function suggestTags(db: Pick<Db, 'tag'>, q: string): Promise<string[]> {
  const tags = await db.tag.findMany({
    where: q ? { name: { contains: likeLiteral(q.toLowerCase()) } } : {},
    orderBy: [{ products: { _count: 'desc' } }, { name: 'asc' }],
    take: 10,
    select: { name: true },
  });
  return tags.map((t) => t.name);
}
