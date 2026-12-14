import type { z } from 'zod';

import { logger } from '../../lib/logger.js';
import { discountPercent, toTaka } from '../../lib/money.js';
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
      const tileOf = (slug: string) => {
        const c = tree.bySlug.get(slug);
        return c
          ? {
              type: 'category' as const,
              slug: c.slug,
              nameBn: c.nameBn,
              nameEn: c.nameEn,
              imageUrl: c.imageUrl,
              icon: c.icon,
              productCount: c.productCount,
              linkUrl: `/category/${c.slug}`,
            }
          : null;
      };
      // No tiles configured: show the top-level categories in menu order.
      const tiles = settings
        ? settings.tiles.map((t) =>
            'categorySlug' in t
              ? tileOf(t.categorySlug)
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
          )
        : tree.roots.map((r) => tileOf(r.slug));
      const shown = tiles.filter((t) => t !== null);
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
