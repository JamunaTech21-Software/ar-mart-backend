import { z } from 'zod';

const SLUG = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

/** Accepts `a,b`, repeated params (`?x=a&x=b`) or both. */
function splitList(v: unknown): unknown[] {
  const parts: unknown[] = Array.isArray(v) ? (v as unknown[]) : [v];
  return parts
    .flatMap((s) => (typeof s === 'string' ? s.split(',') : [s]))
    .map((s) => (typeof s === 'string' ? s.trim() : s))
    .filter((s) => s !== '');
}

/** Accepts `a,b`, repeated params (`?x=a&x=b`) or both. */
const list = <T extends z.ZodType>(item: T, max: number) =>
  z.preprocess(splitList, z.array(item).max(max));

const optionalList = <T extends z.ZodType>(item: T, max: number) =>
  z.preprocess((v) => (v === undefined || v === '' ? undefined : v), list(item, max).optional());

const flag = z.preprocess((v) => (v === '' ? undefined : v), z.stringbool().optional());

export const PRODUCT_SORTS = ['relevance', 'popular', 'newest', 'price_asc', 'price_desc'] as const;
export type ProductSort = (typeof PRODUCT_SORTS)[number];

export const PRODUCTS_PAGE_SIZE = 12;

export const ProductListQuerySchema = z
  .object({
    q: z
      .preprocess(
        (v) => (typeof v === 'string' && v.trim() === '' ? undefined : v),
        z.string().trim().max(100).optional(),
      )
      .meta({
        description:
          'Search: every word must match part of the Bangla or English name, a SKU or a tag',
        example: 'chili',
      }),
    category: z.string().regex(SLUG).max(140).optional().meta({
      description:
        'Category page or header dropdown: this category and all its sub-categories. Unknown slug → 404',
      example: 'spices',
    }),
    subcategory: optionalList(z.string().regex(SLUG).max(140), 20).meta({
      description:
        'Category checkboxes (comma-separated slugs, each with its sub-categories). Unknown slugs are ignored',
      example: 'ground-spices,whole-spices',
    }),
    minPrice: z.coerce
      .number()
      .min(0)
      .max(10_000_000)
      .optional()
      .meta({ description: 'Taka', example: 100 }),
    maxPrice: z.coerce
      .number()
      .min(0)
      .max(10_000_000)
      .optional()
      .meta({ description: 'Taka', example: 500 }),
    weight: optionalList(z.coerce.number().int().min(1).max(1_000_000), 20).meta({
      description: 'Weight chips in grams (comma-separated)',
      example: '250,500',
    }),
    inStock: flag.meta({ description: '"In stock only"', example: 'true' }),
    onOffer: flag.meta({
      description: '"On offer": shown price is below the old price (the /offers page)',
      example: 'true',
    }),
    minRating: z.coerce
      .number()
      .min(1)
      .max(5)
      .optional()
      .meta({ description: '"4★ & up" = 4', example: 4 }),
    sort: z
      .enum(PRODUCT_SORTS)
      .optional()
      .meta({ description: 'Default: relevance when q is given, otherwise popular' }),
    page: z.coerce.number().int().min(1).max(1000).default(1),
    limit: z.coerce.number().int().min(1).max(48).default(PRODUCTS_PAGE_SIZE),
  })
  .refine((q) => q.minPrice === undefined || q.maxPrice === undefined || q.minPrice <= q.maxPrice, {
    error: 'minPrice must not be more than maxPrice',
    path: ['minPrice'],
  });

export type ProductListQuery = z.output<typeof ProductListQuerySchema>;

const count = z.number().int();

export const ProductFacetsSchema = z
  .object({
    categories: z
      .array(z.object({ slug: z.string(), nameBn: z.string(), nameEn: z.string(), count }))
      .meta({
        description:
          'Category checkboxes: sub-categories of `category` (top-level categories when there is none)',
      }),
    price: z.object({ min: z.number(), max: z.number() }).nullable().meta({
      description:
        'Price slider limits in Taka (ignoring the price filter); null when nothing matches',
    }),
    weights: z
      .array(z.object({ grams: count, labelBn: z.string(), labelEn: z.string(), count }))
      .meta({ description: 'Weight chips available in this category/search' }),
    inStock: count.meta({ description: 'Count next to "In stock only"' }),
    onOffer: count.meta({ description: 'Count next to "On offer"' }),
    rating4Plus: count.meta({ description: 'Count next to "4★ & up"' }),
  })
  .meta({
    id: 'ProductFacets',
    description:
      'Filter options with counts. Each count = how many products there would be with that option ticked and the other filters unchanged.',
  });

export type ProductFacets = z.infer<typeof ProductFacetsSchema>;

export const ProductListMetaSchema = z
  .object({
    page: count.meta({ example: 1 }),
    limit: count.meta({ example: 12 }),
    total: count.meta({ example: 15 }),
    totalPages: count.meta({ example: 2 }),
    sort: z.enum(PRODUCT_SORTS).meta({ description: 'The sort used' }),
    facets: ProductFacetsSchema,
  })
  .meta({ id: 'ProductListMeta' });
