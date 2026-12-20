import { z } from 'zod';

import { SLUG_PATTERN } from '../../lib/slug.js';
import { CATEGORY_ICONS, UploadPathSchema } from '../content/content.schemas.js';

const Name = z.string().trim().min(1).max(120);
const Id = z.number().int().positive();

const Slug = z
  .string()
  .trim()
  .max(140)
  .regex(SLUG_PATTERN, { error: 'use lower-case letters, digits and hyphens, e.g. ground-spices' });

const fields = {
  nameBn: Name.meta({ example: 'আচার' }),
  nameEn: Name.meta({ example: 'Pickles' }),
  parentId: Id.nullable().meta({ description: 'A top-level category; null = top level' }),
  imagePath: UploadPathSchema.refine((p) => p.startsWith('categories/'), {
    error: 'upload the image with folder=categories',
  })
    .nullable()
    .meta({
      description: '`path` from POST /uploads/images?folder=categories. Replaces the icon',
    }),
  icon: z.enum(CATEGORY_ICONS).nullable().meta({ description: 'Replaces the image' }),
  showInMenu: z.boolean(),
};

const oneOfImageAndIcon = (b: {
  imagePath?: string | null | undefined;
  icon?: string | null | undefined;
}) => !(b.imagePath && b.icon);
const ONE_OF = { error: 'choose an image or an icon, not both', path: ['icon'] };

export const CreateCategoryBody = z
  .object({
    ...fields,
    slug: Slug.optional().meta({ description: 'Made from the English name when left out' }),
    parentId: fields.parentId.default(null),
    imagePath: fields.imagePath.default(null),
    icon: fields.icon.default(null),
    showInMenu: fields.showInMenu.default(true),
  })
  .refine(oneOfImageAndIcon, ONE_OF);

export const UpdateCategoryBody = z
  .object({ ...fields, slug: Slug })
  .partial()
  .refine(oneOfImageAndIcon, ONE_OF)
  .refine((b) => Object.values(b).some((v) => v !== undefined), 'Nothing to change');

export const CategoryIdParams = z.object({ id: z.coerce.number().int().positive() });

export const CategoryOrderBody = z.object({
  parentId: Id.nullable().meta({ description: 'null = the top level' }),
  ids: z
    .array(Id)
    .min(1)
    .max(500)
    .refine((ids) => new Set(ids).size === ids.length, { error: 'an id appears twice' })
    .meta({ description: 'Every category of this level, in the new order', example: [1, 5, 6] }),
});

/** A category as the admin panel sees it. */
export interface AdminCategory {
  id: number;
  parentId: number | null;
  slug: string;
  nameBn: string;
  nameEn: string;
  imagePath: string | null;
  imageUrl: string | null;
  icon: string | null;
  showInMenu: boolean;
  productCount: number;
  isFixed: boolean;
  children: AdminCategory[];
}

export const AdminCategorySchema: z.ZodType<AdminCategory> = z.object({
  id: z.number().int(),
  parentId: z.number().int().nullable(),
  slug: z.string().meta({ example: 'ground-spices' }),
  nameBn: z.string().meta({ example: 'গুঁড়া মশলা' }),
  nameEn: z.string().meta({ example: 'Ground spices' }),
  imagePath: z.string().nullable(),
  imageUrl: z.url().nullable(),
  icon: z.string().nullable(),
  showInMenu: z.boolean(),
  productCount: z.number().int().meta({
    description: 'All products, drafts too, in this category and its sub-categories',
  }),
  isFixed: z.boolean().meta({
    description: 'true = the shop needs it (Combo offers): no delete, and the slug stays',
  }),
  get children() {
    return z.array(AdminCategorySchema);
  },
});
z.globalRegistry.add(AdminCategorySchema, {
  id: 'AdminCategory',
  description: 'A category in the admin panel, with its sub-categories in menu order',
});
