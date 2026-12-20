import type { z } from 'zod';

import type { Category, Prisma, PrismaClient } from '../../generated/prisma/client.js';
import { conflict, notFound, validationError } from '../../lib/http/errors.js';
import { freeSlug, slugify } from '../../lib/slug.js';
import { COMBO_CATEGORY_SLUG } from '../home/home.repository.js';
import { fileExists } from '../uploads/storage.service.js';
import type {
  AdminCategory,
  CategoryOrderBody,
  CreateCategoryBody,
  UpdateCategoryBody,
} from './admin-categories.schemas.js';
import type { CategoryNode } from './categories.schemas.js';
import { buildCategoryTree } from './categories.service.js';
import { renameShopLinks } from './shop-links.js';

/** Managing categories (PDF 17, plan.md P6-BE-01). Two levels: a parent is always top level. */
type Db = PrismaClient;
type Tx = Prisma.TransactionClient;

const ORDER_STEP = 10;

/** The whole tree in menu order, also categories that are not in the menu. */
export async function listAdminCategories(
  db: Pick<Db, 'category' | 'product'>,
): Promise<AdminCategory[]> {
  const [rows, counts] = await Promise.all([
    db.category.findMany(),
    db.product.groupBy({ by: ['categoryId'], _count: { _all: true } }),
  ]);
  const byId = new Map(rows.map((r) => [r.id, r]));
  const toAdmin = (n: CategoryNode): AdminCategory => ({
    ...n,
    parentId: byId.get(n.id)?.parentId ?? null,
    imagePath: byId.get(n.id)?.imagePath ?? null,
    isFixed: n.slug === COMBO_CATEGORY_SLUG,
    children: n.children.map(toAdmin),
  });
  const tree = buildCategoryTree(rows, new Map(counts.map((c) => [c.categoryId, c._count._all])));
  return tree.roots.map(toAdmin);
}

export async function getAdminCategory(
  db: Pick<Db, 'category' | 'product'>,
  id: number,
): Promise<AdminCategory> {
  const found = (await listAdminCategories(db))
    .flatMap((c) => [c, ...c.children])
    .find((c) => c.id === id);
  if (!found) throw notFound('Category not found');
  return found;
}

/**
 * Runs one change at a time: all category rows are locked first, so two staff members can never
 * create a third level, the same slug or a mixed-up order together. `all` is read after the lock.
 */
function change<T>(db: Db, run: (tx: Tx, all: Category[]) => Promise<T>): Promise<T> {
  return db.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM categories ORDER BY id FOR UPDATE`;
    return run(tx, await tx.category.findMany());
  });
}

const fieldError = (path: string, message: string) =>
  validationError([{ location: 'body', path, message }]);

function find(all: Category[], id: number): Category {
  const row = all.find((c) => c.id === id);
  if (!row) throw notFound('Category not found');
  return row;
}

function checkParent(all: Category[], parentId: number | null, self?: Category): void {
  if (parentId === null) return;
  const parent = all.find((c) => c.id === parentId);
  if (!parent) throw fieldError('parentId', 'this category does not exist');
  if (parent.id === self?.id) throw fieldError('parentId', 'a category cannot be its own parent');
  if (parent.parentId !== null) {
    throw fieldError('parentId', 'choose a top-level category');
  }
  if (self && all.some((c) => c.parentId === self.id)) {
    throw conflict('This category has sub-categories, so it must stay at the top level');
  }
}

/** Also stops a double click on "Add category" from adding it twice. */
function checkName(all: Category[], c: Pick<Category, 'nameEn' | 'parentId'>, selfId?: number) {
  const name = c.nameEn.toLowerCase();
  const same = (o: Category) =>
    o.id !== selfId && o.parentId === c.parentId && o.nameEn.toLowerCase() === name;
  if (all.some(same)) throw conflict(`There is already a category "${c.nameEn}" at this level`);
}

function checkSlug(all: Category[], slug: string, selfId?: number): void {
  if (all.some((c) => c.slug === slug && c.id !== selfId)) {
    throw conflict(`The address "${slug}" is already used by another category`);
  }
}

async function checkImage(path: string | null | undefined): Promise<void> {
  if (path && !(await fileExists(path))) {
    throw fieldError('imagePath', 'this image does not exist; upload it again');
  }
}

const lastPlace = (all: Category[], parentId: number | null) =>
  Math.max(0, ...all.filter((c) => c.parentId === parentId).map((c) => c.sortOrder)) + ORDER_STEP;

/** A new category is the last one of its level. */
export async function createCategory(
  db: Db,
  { slug: wanted, ...input }: z.output<typeof CreateCategoryBody>,
): Promise<number> {
  await checkImage(input.imagePath);
  return change(db, async (tx, all) => {
    checkParent(all, input.parentId);
    checkName(all, input);
    let slug = wanted;
    if (slug === undefined) {
      const made = slugify(input.nameEn);
      if (!made) throw fieldError('slug', 'the English name has no English letters; enter a slug');
      slug = freeSlug(made, new Set(all.map((c) => c.slug)));
    }
    checkSlug(all, slug);
    const row = await tx.category.create({
      data: { ...input, slug, sortOrder: lastPlace(all, input.parentId) },
    });
    return row.id;
  });
}

export async function updateCategory(
  db: Db,
  id: number,
  input: z.output<typeof UpdateCategoryBody>,
): Promise<void> {
  await checkImage(input.imagePath);
  await change(db, async (tx, all) => {
    const before = find(all, id);
    const data: Prisma.CategoryUncheckedUpdateInput = {};
    if (input.nameBn !== undefined) data.nameBn = input.nameBn;
    if (input.nameEn !== undefined) data.nameEn = input.nameEn;
    if (input.showInMenu !== undefined) data.showInMenu = input.showInMenu;
    // An image replaces the icon and the other way round (PDF 17 "Square image or pick an icon").
    if (input.imagePath !== undefined) data.imagePath = input.imagePath;
    if (input.icon !== undefined) data.icon = input.icon;
    if (input.imagePath) data.icon = null;
    if (input.icon) data.imagePath = null;

    const { parentId = before.parentId, nameEn = before.nameEn, slug = before.slug } = input;
    if (parentId !== before.parentId) {
      checkParent(all, parentId, before);
      data.parentId = parentId;
      data.sortOrder = lastPlace(all, parentId);
    }
    if (parentId !== before.parentId || nameEn !== before.nameEn) {
      checkName(all, { nameEn, parentId }, id);
    }
    if (slug !== before.slug) {
      if (before.slug === COMBO_CATEGORY_SLUG) {
        throw conflict('The shop needs this address for the Combo offers section');
      }
      checkSlug(all, slug, id);
      data.slug = slug;
      await renameShopLinks(tx, 'category', before.slug, slug);
    }
    await tx.category.update({ where: { id }, data });
  });
}

export function deleteCategory(db: Db, id: number): Promise<void> {
  return change(db, async (tx, all) => {
    const row = find(all, id);
    if (row.slug === COMBO_CATEGORY_SLUG) {
      throw conflict('The home page needs this category for the Combo offers section');
    }
    const children = all.filter((c) => c.parentId === id).length;
    const products = await tx.product.count({ where: { categoryId: id } });
    if (children || products) {
      throw conflict(
        children
          ? 'This category has sub-categories. Move or delete them first'
          : 'This category has products. Move them to another category first',
        { subcategories: children, products },
      );
    }
    await tx.category.delete({ where: { id } });
  });
}

/** Saves the order of one level. The list must be complete, so nobody's change is lost. */
export function orderCategories(
  db: Db,
  { parentId, ids }: z.output<typeof CategoryOrderBody>,
): Promise<void> {
  return change(db, async (tx, all) => {
    const level = new Map(all.filter((c) => c.parentId === parentId).map((c) => [c.id, c]));
    if (level.size !== ids.length || ids.some((id) => !level.has(id))) {
      throw conflict('The categories have changed in the meantime. Reload the page and try again');
    }
    for (const [i, id] of ids.entries()) {
      const sortOrder = (i + 1) * ORDER_STEP;
      if (level.get(id)?.sortOrder !== sortOrder) {
        await tx.category.update({ where: { id }, data: { sortOrder } });
      }
    }
  });
}
