import type { z } from 'zod';

import { logger } from '../../lib/logger.js';
import { discountPercent, toTaka } from '../../lib/money.js';
import type { CategoryNode } from '../catalog/categories.schemas.js';
import type { CategoryTree } from '../catalog/categories.service.js';
import {
  type ProductSummary,
  type ProductSummaryRow,
  toProductSummary,
} from '../catalog/product-summary.js';
import { HomeSectionSettingsSchemas } from '../content/content.schemas.js';
import { publicUrlFor } from '../uploads/storage.service.js';
import type { HomeData } from './home.repository.js';
import { JUST_FOR_YOU_PAGE_SIZE, type Home, type HomeSection } from './home.schemas.js';

const summaries = (rows: ProductSummaryRow[]): ProductSummary[] =>
  rows.map((r) => toProductSummary(r)).filter((s): s is ProductSummary => s !== null);

/** Section settings through their schema; invalid settings are logged and ignored so the page still renders. */
type Settings = typeof HomeSectionSettingsSchemas;
type CategoryTileSetting = z.output<Settings['CATEGORIES']>['tiles'][number];
type LinkTileSetting = Exclude<CategoryTileSetting, { categorySlug: string }>;
function settingsOf<K extends keyof Settings>(
  key: K,
  value: unknown,
): z.output<Settings[K]> | null {
  if (value === null || value === undefined) return null;
  const parsed = HomeSectionSettingsSchemas[key].safeParse(value);
  if (parsed.success) return parsed.data as z.output<Settings[K]>;
  logger.warn(
    { section: key, issues: parsed.error.issues.slice(0, 5) },
    'Invalid home section settings; ignored',
  );
  return null;
}

/**
 * The categories for the configured tiles. The table of PDF 17 drives them: tiles of one level
 * stand in menu order, and a top-level category without a tile gets one as soon as the shop has a
 * product in it. Link tiles and tiles of other levels keep their place.
 */
export function tilesInMenuOrder(
  tree: CategoryTree,
  tiles: CategoryTileSetting[],
): (CategoryNode | LinkTileSetting)[] {
  const configured = tiles.map((t) =>
    'categorySlug' in t ? (tree.bySlug.get(t.categorySlug) ?? null) : t,
  );
  const shown = new Set(configured);
  const isCategory = (t: (typeof configured)[number]) => t !== null && 'slug' in t;
  configured.splice(
    configured.findLastIndex(isCategory) + 1,
    0,
    ...tree.roots.filter((r) => !shown.has(r) && r.productCount > 0),
  );
  const all = new Set(configured);
  const queues = new Map<CategoryNode | undefined, CategoryNode[]>();
  return configured.flatMap((t): (CategoryNode | LinkTileSetting)[] => {
    if (t === null) return [];
    if (!('slug' in t)) return [t];
    const parent = tree.parentOf.get(t.id);
    const queue = queues.get(parent) ?? (parent?.children ?? tree.roots).filter((c) => all.has(c));
    queues.set(parent, queue);
    const next = queue.shift();
    return next ? [next] : [];
  });
}

function buildSection(key: string, rawSettings: unknown, d: HomeData): HomeSection | null {
  switch (key) {
    case 'HERO': {
      const settings = settingsOf('HERO', rawSettings);
      const slides = d.slides.map((s) => ({
        id: s.id,
        headlineBn: s.headlineBn,
        headlineEn: s.headlineEn,
        subtitleBn: s.subtitleBn,
        subtitleEn: s.subtitleEn,
        ctaLabelBn: s.ctaLabelBn,
        ctaLabelEn: s.ctaLabelEn,
        linkUrl: s.linkUrl,
        desktopImageUrl: publicUrlFor(s.desktopImagePath),
        mobileImageUrl: publicUrlFor(s.mobileImagePath),
      }));
      const promoTiles = (settings?.promoTiles ?? []).map(({ imagePath, ...t }) => ({
        ...t,
        imageUrl: publicUrlFor(imagePath),
      }));
      return slides.length || promoTiles.length ? { key: 'HERO', slides, promoTiles } : null;
    }
    case 'TRUST_STRIP': {
      const settings = settingsOf('TRUST_STRIP', rawSettings);
      return settings?.badges.length ? { key: 'TRUST_STRIP', badges: settings.badges } : null;
    }
    case 'CATEGORIES': {
      const tree = d.categoryTree;
      if (!tree) return null;
      const settings = settingsOf('CATEGORIES', rawSettings);
      // No tiles configured: show the top-level categories in menu order.
      const shown = (settings ? tilesInMenuOrder(tree, settings.tiles) : tree.roots).map((t) =>
        'slug' in t
          ? {
              type: 'category' as const,
              slug: t.slug,
              nameBn: t.nameBn,
              nameEn: t.nameEn,
              imageUrl: t.imageUrl,
              icon: t.icon,
              productCount: t.productCount,
              linkUrl: `/category/${t.slug}`,
            }
          : {
              type: 'link' as const,
              slug: null,
              nameBn: t.labelBn,
              nameEn: t.labelEn,
              imageUrl: null,
              icon: t.icon,
              productCount: null,
              linkUrl: t.linkUrl,
            },
      );
      return shown.length ? { key: 'CATEGORIES', tiles: shown } : null;
    }
    case 'FLASH_SALE': {
      const sale = d.flashSale;
      if (!sale) return null;
      const items = sale.items.flatMap((item) => {
        const { product, ...variant } = item.variant;
        if (product.status !== 'PUBLISHED') return [];
        const summary = toProductSummary(product, variant);
        if (!summary) return [];
        return [
          {
            product: summary,
            salePrice: toTaka(item.salePrice),
            regularPrice: toTaka(variant.price),
            discountPercent: discountPercent(item.salePrice, variant.price),
            soldCount: item.soldCount,
            quantityLimit: item.quantityLimit,
            soldPercent: Math.min(100, Math.round((item.soldCount / item.quantityLimit) * 100)),
          },
        ];
      });
      return items.length
        ? {
            key: 'FLASH_SALE',
            flashSale: {
              id: sale.id,
              titleBn: sale.titleBn,
              titleEn: sale.titleEn,
              endsAt: sale.endsAt.toISOString(),
              items,
            },
          }
        : null;
    }
    case 'BEST_SELLERS': {
      const products = summaries(d.bestSellers);
      return products.length ? { key: 'BEST_SELLERS', products } : null;
    }
    case 'BRAND_BANNER': {
      const settings = settingsOf('BRAND_BANNER', rawSettings);
      if (!settings) return null;
      const { imagePaths, textBn, textEn, ...banner } = settings.banner;
      return {
        key: 'BRAND_BANNER',
        banner: {
          ...banner,
          textBn: textBn ?? null,
          textEn: textEn ?? null,
          imageUrls: imagePaths.map(publicUrlFor),
        },
      };
    }
    case 'COMBO_OFFERS': {
      const products = summaries(d.combos);
      return products.length ? { key: 'COMBO_OFFERS', products } : null;
    }
    case 'JUST_FOR_YOU': {
      if (!d.justForYou) return null;
      const products = summaries(d.justForYou.rows);
      return products.length
        ? { key: 'JUST_FOR_YOU', products, hasMore: d.justForYou.total > JUST_FOR_YOU_PAGE_SIZE }
        : null;
    }
    case 'TESTIMONIALS': {
      const testimonials = d.testimonials.map((t) => ({
        id: t.id,
        quoteBn: t.quoteBn,
        quoteEn: t.quoteEn,
        authorName: t.authorName,
        locationBn: t.locationBn,
        locationEn: t.locationEn,
        rating: t.rating,
      }));
      return testimonials.length ? { key: 'TESTIMONIALS', testimonials } : null;
    }
    default:
      return null;
  }
}

/** Builds the home page: enabled sections in the admin's order, leaving out sections with nothing to show. */
export function buildHome(d: HomeData): Home {
  return {
    serverTime: d.now.toISOString(),
    sections: d.sections
      .map((s) => buildSection(s.key, s.settings, d))
      .filter((s): s is HomeSection => s !== null),
  };
}

export { summaries };
