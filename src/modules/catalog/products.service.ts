import type { CategoryNode } from './categories.schemas.js';
import type { CategoryTree } from './categories.service.js';
import type { ProductFacets, ProductSort } from './products.schemas.js';

/** The fields of one product needed to filter, count and sort (variants in sortOrder). */
export interface Candidate {
  id: number;
  nameBn: string;
  nameEn: string;
  categoryId: number;
  soldCount: number;
  publishedAt: Date | null;
  rating: number;
  defaultVariantId: number | null;
  variants: {
    id: number;
    sku: string;
    labelBn: string;
    labelEn: string;
    weightGrams: number | null;
    price: number;
    compareAtPrice: number | null;
    stock: number;
  }[];
}

type Variant = Candidate['variants'][number];

/** Filters after parsing: prices in poisha, category slugs resolved to sets of category ids. */
export interface Filters {
  categoryIds: Set<number> | null;
  minPrice: number | null;
  maxPrice: number | null;
  weights: Set<number> | null;
  inStock: boolean;
  onOffer: boolean;
  minRating: number | null;
}

export const NO_FILTERS: Filters = {
  categoryIds: null,
  minPrice: null,
  maxPrice: null,
  weights: null,
  inStock: false,
  onOffer: false,
  minRating: null,
};

/** Ids of a category and all its descendants. */
export function subtreeIds(node: CategoryNode): number[] {
  return [node.id, ...node.children.flatMap(subtreeIds)];
}

/**
 * The variant the card shows, or null if the product does not match. Normally the default variant;
 * when a weight/price/stock/offer filter rules it out, the first other variant (in sortOrder) that
 * passes — so "1kg" shows the 1 kg pack and its price.
 */
export function shownVariant(p: Candidate, f: Filters): Variant | null {
  if (f.categoryIds && !f.categoryIds.has(p.categoryId)) return null;
  if (f.minRating !== null && p.rating < f.minRating) return null;
  const def = p.variants.find((v) => v.id === p.defaultVariantId);
  if (!def) return null;
  const ordered = [def, ...p.variants.filter((v) => v !== def)];
  return (
    ordered.find(
      (v) =>
        (!f.weights || (v.weightGrams !== null && f.weights.has(v.weightGrams))) &&
        (f.minPrice === null || v.price >= f.minPrice) &&
        (f.maxPrice === null || v.price <= f.maxPrice) &&
        (!f.inStock || v.stock > 0) &&
        (!f.onOffer || (v.compareAtPrice !== null && v.compareAtPrice > v.price)),
    ) ?? null
  );
}

const countWith = (all: Candidate[], f: Filters) =>
  all.reduce((n, p) => (shownVariant(p, f) ? n + 1 : n), 0);

/**
 * Filter options with counts (PDF 02). Each option is counted with every other filter applied,
 * as if it were ticked on its own.
 */
export function buildFacets(
  all: Candidate[],
  f: Filters,
  categoryOptions: CategoryNode[],
): ProductFacets {
  const prices = all.flatMap((p) => {
    const v = shownVariant(p, { ...f, minPrice: null, maxPrice: null });
    return v ? [v.price] : [];
  });

  const weightLabels = new Map<number, { labelBn: string; labelEn: string }>();
  for (const p of all)
    for (const v of p.variants)
      if (v.weightGrams !== null && !weightLabels.has(v.weightGrams))
        weightLabels.set(v.weightGrams, { labelBn: v.labelBn, labelEn: v.labelEn });

  return {
    categories: categoryOptions.map((c) => ({
      slug: c.slug,
      nameBn: c.nameBn,
      nameEn: c.nameEn,
      count: countWith(all, { ...f, categoryIds: new Set(subtreeIds(c)) }),
    })),
    price: prices.length
      ? { min: Math.min(...prices) / 100, max: Math.max(...prices) / 100 }
      : null,
    weights: [...weightLabels.entries()]
      .sort(([a], [b]) => a - b)
      .map(([grams, label]) => ({
        grams,
        ...label,
        count: countWith(all, { ...f, weights: new Set([grams]) }),
      })),
    inStock: countWith(all, { ...f, inStock: true }),
    onOffer: countWith(all, { ...f, onOffer: true }),
    rating4Plus: countWith(all, { ...f, minRating: Math.max(4, f.minRating ?? 0) }),
  };
}

/** Search words: lower-case, at most 5, so a long query cannot make a huge SQL condition. */
export function searchTerms(q: string | undefined): string[] {
  if (!q) return [];
  return [...new Set(q.toLowerCase().split(/\s+/).filter(Boolean))].slice(0, 5);
}

/** Higher = better match: whole name, then name start, then name contains, SKU, all words, tags. */
export function relevance(p: Candidate, q: string): number {
  const query = q.trim().toLowerCase();
  const terms = searchTerms(q);
  const names = [p.nameEn.toLowerCase(), p.nameBn.toLowerCase()];
  const skus = p.variants.map((v) => v.sku.toLowerCase());
  if (names.includes(query)) return 100;
  if (skus.includes(query)) return 90;
  if (names.some((n) => n.startsWith(query))) return 70;
  if (names.some((n) => n.includes(query))) return 50;
  if (terms.every((t) => names.some((n) => n.includes(t)))) return 30;
  if (skus.some((s) => s.includes(query))) return 20;
  return 10; // matched through tags or words spread over name / SKU / tags
}

export interface Ranked {
  product: Candidate;
  variant: Variant;
}

export function sortProducts(rows: Ranked[], sort: ProductSort, q: string | undefined): Ranked[] {
  const score =
    sort === 'relevance' && q
      ? new Map(rows.map((r) => [r.product.id, relevance(r.product, q)]))
      : null;
  const time = (d: Date | null) => d?.getTime() ?? 0;
  const by: Record<ProductSort, (a: Ranked, b: Ranked) => number> = {
    relevance: (a, b) =>
      (score?.get(b.product.id) ?? 0) - (score?.get(a.product.id) ?? 0) ||
      b.product.soldCount - a.product.soldCount,
    popular: (a, b) => b.product.soldCount - a.product.soldCount,
    newest: (a, b) => time(b.product.publishedAt) - time(a.product.publishedAt),
    price_asc: (a, b) => a.variant.price - b.variant.price,
    price_desc: (a, b) => b.variant.price - a.variant.price,
  };
  return [...rows].sort((a, b) => by[sort](a, b) || a.product.id - b.product.id);
}

/** Category checkbox options: children of the category in scope, or the top-level categories. */
export function categoryOptions(tree: CategoryTree, scope: CategoryNode | null): CategoryNode[] {
  return scope ? scope.children : tree.roots;
}
