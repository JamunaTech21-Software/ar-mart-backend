import { z } from 'zod';

import { SLUG_PATTERN } from '../../lib/slug.js';

const nodeFields = {
  id: z.number().int().meta({ example: 2 }),
  slug: z.string().meta({ example: 'ground-spices' }),
  nameBn: z.string().meta({ example: 'গুঁড়া মশলা' }),
  nameEn: z.string().meta({ example: 'Ground spices' }),
  imageUrl: z
    .url()
    .nullable()
    .meta({ example: 'http://localhost:4100/uploads/categories/sample/ground-spices.jpg' }),
  icon: z
    .string()
    .nullable()
    .meta({ description: 'Icon name when there is no image (see CATEGORY_ICONS)', example: null }),
  showInMenu: z.boolean().meta({ description: 'Shown in the category nav bar under the header' }),
  productCount: z.number().int().meta({
    description: 'Published products in this category and all its sub-categories',
    example: 9,
  }),
};

/** A category with its sub-categories (recursive), in menu order. */
export interface CategoryNode {
  id: number;
  slug: string;
  nameBn: string;
  nameEn: string;
  imageUrl: string | null;
  icon: string | null;
  showInMenu: boolean;
  productCount: number;
  children: CategoryNode[];
}

export const CategoryNodeSchema: z.ZodType<CategoryNode> = z.object({
  ...nodeFields,
  get children() {
    return z.array(CategoryNodeSchema);
  },
});
// Registered on the same instance (not via .meta(), which copies the schema), so the recursive
// `children` becomes a $ref to CategoryNode in the OpenAPI spec.
z.globalRegistry.add(CategoryNodeSchema, {
  id: 'CategoryNode',
  description: 'A category with its sub-categories, in menu order',
});

export const CategoryCrumbSchema = z
  .object({ slug: z.string(), nameBn: z.string(), nameEn: z.string() })
  .meta({ id: 'CategoryCrumb' });

export const CategoryDetailSchema = z
  .object({
    ...nodeFields,
    children: z.array(CategoryNodeSchema),
    parent: CategoryCrumbSchema.nullable(),
    breadcrumb: z
      .array(CategoryCrumbSchema)
      .meta({ description: 'From the top-level category down to this one (PDF 02 breadcrumb)' }),
  })
  .meta({ id: 'CategoryDetail' });

export type CategoryDetail = z.infer<typeof CategoryDetailSchema>;

export const CategorySlugParamsSchema = z.object({
  slug: z
    .string()
    .max(140)
    .regex(SLUG_PATTERN, { error: 'must be a category slug, e.g. ground-spices' })
    .meta({ example: 'ground-spices' }),
});
