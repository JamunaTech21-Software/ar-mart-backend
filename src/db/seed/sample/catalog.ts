import type { Prisma, PrismaClient } from '../../../generated/prisma/client.js';
import {
  CATEGORIES,
  PRODUCTS,
  REVIEW_NAMES,
  REVIEW_TEXTS,
  type SampleVariant,
} from './catalog-data.js';
import { sampleImage } from './images.js';
import { DAY_MS, bnDigits, seededRandom, tk, volumeLabels, weightLabels } from './util.js';

const escapeHtml = (s: string) =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const list = (items: string[]) =>
  `<ul>${items.map((i) => `<li>${escapeHtml(i)}</li>`).join('')}</ul>`;

const USAGE_BN = list([
  'প্রয়োজনমতো পরিমাণে ব্যবহার করুন।',
  'ব্যবহারের পর ঢাকনা শক্ত করে বন্ধ করুন।',
  'ঠান্ডা ও শুকনো জায়গায় রাখুন, সরাসরি রোদ থেকে দূরে।',
]);
const USAGE_EN = list([
  'Use as much as your recipe needs.',
  'Close the lid tightly after use.',
  'Store in a cool, dry place away from direct sunlight.',
]);

function variantLabels(v: SampleVariant): {
  labelBn: string;
  labelEn: string;
  weightGrams: number | null;
} {
  if (v.unit === 'ml') return { ...volumeLabels(v.size), weightGrams: null };
  if (v.unit === 'pack')
    return {
      labelBn: `${bnDigits(v.size)} প্যাক`,
      labelEn: `${String(v.size)} pack`,
      weightGrams: null,
    };
  return { ...weightLabels(v.size), weightGrams: v.size };
}

/** Star rating with a realistic spread (mostly 5 and 4). */
function drawRating(random: () => number): number {
  const r = random();
  if (r < 0.8) return 5;
  if (r < 0.93) return 4;
  if (r < 0.97) return 3;
  if (r < 0.99) return 2;
  return 1;
}

/**
 * Sample categories, brand, products (variants, images, tags) and reviews.
 * Create-if-missing by slug: re-running never duplicates or overwrites edits.
 */
export async function seedSampleCatalog(prisma: PrismaClient): Promise<void> {
  const brand = await prisma.brand.upsert({
    where: { slug: 'ar-mart' },
    create: { name: 'AR Mart', slug: 'ar-mart' },
    update: {},
  });

  const categoryIds = new Map<string, number>();
  for (const [index, c] of CATEGORIES.entries()) {
    const parentId = c.parent === undefined ? null : categoryIds.get(c.parent);
    if (parentId === undefined)
      throw new Error(`Category ${c.slug}: parent ${String(c.parent)} must come first`);
    const row = await prisma.category.upsert({
      where: { slug: c.slug },
      create: {
        slug: c.slug,
        nameBn: c.nameBn,
        nameEn: c.nameEn,
        parentId,
        imagePath: c.image === undefined ? null : sampleImage('categories', c.image),
        icon: c.icon ?? null,
        sortOrder: (index + 1) * 10,
        showInMenu: c.showInMenu,
      },
      update: {},
    });
    categoryIds.set(c.slug, row.id);
  }

  const now = Date.now();
  for (const [index, p] of PRODUCTS.entries()) {
    if (await prisma.product.findUnique({ where: { slug: p.slug }, select: { id: true } }))
      continue;
    const categoryId = categoryIds.get(p.category);
    if (categoryId === undefined)
      throw new Error(`Product ${p.slug}: unknown category ${p.category}`);
    const defaultVariant = p.variants.find((v) => v.sku === p.defaultSku);
    if (!defaultVariant)
      throw new Error(`Product ${p.slug}: default SKU ${p.defaultSku} is not one of its variants`);
    const defaultLabel = variantLabels(defaultVariant);

    const product = await prisma.product.create({
      data: {
        slug: p.slug,
        nameBn: p.nameBn,
        nameEn: p.nameEn,
        shortDescriptionBn: p.shortBn,
        shortDescriptionEn: p.shortEn,
        descriptionBn: `<h3>কেন AR Mart-এর ${escapeHtml(p.nameBn)}?</h3>${list(p.pointsBn)}`,
        descriptionEn: `<h3>Why AR Mart ${escapeHtml(p.nameEn)}?</h3>${list(p.pointsEn)}`,
        usageBn: USAGE_BN,
        usageEn: USAGE_EN,
        categoryId,
        brandId: brand.id,
        status: 'PUBLISHED',
        publishedAt: new Date(now - p.publishedDaysAgo * DAY_MS),
        showOnHomepage: p.showOnHomepage ?? false,
        isNewArrival: p.badges?.newArrival ?? false,
        isBestSeller: p.badges?.bestSeller ?? false,
        isHotDeal: p.badges?.hotDeal ?? false,
        isPureNatural: p.badges?.pureNatural ?? false,
        metaTitle: `${p.nameBn} ${defaultLabel.labelBn} | AR Mart`,
        metaDescription: p.shortBn,
        soldCount: p.soldCount,
        variants: {
          create: p.variants.map((v, i) => {
            const labels = variantLabels(v);
            return {
              ...labels,
              sku: v.sku,
              price: tk(v.price),
              compareAtPrice: v.compareAt === undefined ? null : tk(v.compareAt),
              costPrice: tk(Math.round(v.price * 0.7)),
              stock: v.stock,
              sortOrder: i,
            };
          }),
        },
        images: {
          create: p.images.map((file, i) => ({
            path: sampleImage('products', file),
            sortOrder: i,
          })),
        },
        tags: {
          create: p.tags.map((name) => ({
            tag: { connectOrCreate: { where: { name }, create: { name } } },
          })),
        },
      },
      include: { variants: { select: { id: true, sku: true } } },
    });
    const defaultVariantId = product.variants.find((v) => v.sku === p.defaultSku)?.id ?? null;

    // Reviews: approved ones are counted; chili powder also gets two pending ones (not shown).
    const random = seededRandom(index + 1);
    const ageDays = Math.min(p.publishedDaysAgo, 120);
    const reviews: Prisma.ReviewCreateManyInput[] = Array.from({ length: p.reviews }, () => ({
      productId: product.id,
      rating: drawRating(random),
      body: REVIEW_TEXTS[Math.floor(random() * REVIEW_TEXTS.length)] ?? null,
      authorName: REVIEW_NAMES[Math.floor(random() * REVIEW_NAMES.length)] ?? 'AR Mart customer',
      status: 'APPROVED',
      createdAt: new Date(now - random() * ageDays * DAY_MS),
    }));
    if (p.slug === 'chili-powder') {
      for (const rating of [2, 1]) {
        reviews.push({
          productId: product.id,
          rating,
          body: 'এখনো যাচাই হয়নি',
          authorName: 'নতুন গ্রাহক',
          status: 'PENDING',
        });
      }
    }
    await prisma.review.createMany({ data: reviews });

    const stats = await prisma.review.aggregate({
      where: { productId: product.id, status: 'APPROVED' },
      _avg: { rating: true },
      _count: { _all: true },
    });
    await prisma.product.update({
      where: { id: product.id },
      data: {
        defaultVariantId,
        ratingAverage: (stats._avg.rating ?? 0).toFixed(2),
        reviewCount: stats._count._all,
      },
    });
  }
}
