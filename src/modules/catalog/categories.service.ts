import type { PrismaClient } from '../../generated/prisma/client.js';
import { notFound } from '../../lib/http/errors.js';
import { publicUrlFor } from '../uploads/storage.service.js';
import type { CategoryDetail, CategoryNode } from './categories.schemas.js';

export interface CategoryRow {
  id: number;
  slug: string;
  nameBn: string;
  nameEn: string;
  parentId: number | null;
  imagePath: string | null;
  icon: string | null;
  showInMenu: boolean;
  sortOrder: number;
}

export interface CategoryTree {
  roots: CategoryNode[];
  bySlug: Map<string, CategoryNode>;
  parentOf: Map<number, CategoryNode>;
}

/**
 * Builds the category tree in menu order. `directCounts` = published products per category;
 * each node's productCount includes all its descendants. Rows whose parent is missing are
 * treated as top level, and a broken parent loop can never hang the request.
 */
export function buildCategoryTree(
  rows: CategoryRow[],
  directCounts: Map<number, number>,
): CategoryTree {
  const sorted = [...rows].sort((a, b) => a.sortOrder - b.sortOrder || a.id - b.id);
  const nodes = new Map<number, CategoryNode>();
  for (const r of sorted) {
    nodes.set(r.id, {
      id: r.id,
      slug: r.slug,
      nameBn: r.nameBn,
      nameEn: r.nameEn,
      imageUrl: r.imagePath === null ? null : publicUrlFor(r.imagePath),
      icon: r.icon,
      showInMenu: r.showInMenu,
      productCount: 0,
      children: [],
    });
  }

  const roots: CategoryNode[] = [];
  const parentOf = new Map<number, CategoryNode>();
  for (const r of sorted) {
    const node = nodes.get(r.id);
    const parent = r.parentId === null ? undefined : nodes.get(r.parentId);
    if (!node) continue;
    if (parent && parent !== node) {
      parent.children.push(node);
      parentOf.set(node.id, parent);
    } else {
      roots.push(node);
    }
  }

  const visiting = new Set<number>();
  const total = (node: CategoryNode): number => {
    if (visiting.has(node.id)) return 0;
    visiting.add(node.id);
    node.productCount =
      (directCounts.get(node.id) ?? 0) + node.children.reduce((sum, c) => sum + total(c), 0);
    visiting.delete(node.id);
    return node.productCount;
  };
  roots.forEach(total);

  const bySlug = new Map([...nodes.values()].map((n) => [n.slug, n]));
  return { roots, bySlug, parentOf };
}

/** Loads all categories and published-product counts (a few dozen rows; one query each). */
export async function loadCategoryTree(
  db: Pick<PrismaClient, 'category' | 'product'>,
): Promise<CategoryTree> {
  const [rows, counts] = await Promise.all([
    db.category.findMany({
      select: {
        id: true,
        slug: true,
        nameBn: true,
        nameEn: true,
        parentId: true,
        imagePath: true,
        icon: true,
        showInMenu: true,
        sortOrder: true,
      },
    }),
    db.product.groupBy({
      by: ['categoryId'],
      where: { status: 'PUBLISHED' },
      _count: { _all: true },
    }),
  ]);
  return buildCategoryTree(rows, new Map(counts.map((c) => [c.categoryId, c._count._all])));
}

/** One category with its sub-categories, parent and breadcrumb. 404 if the slug is unknown. */
export function categoryDetail(tree: CategoryTree, slug: string): CategoryDetail {
  const node = tree.bySlug.get(slug);
  if (!node) throw notFound('Category not found');
  const breadcrumb: CategoryDetail['breadcrumb'] = [];
  const seen = new Set<number>();
  for (let n: CategoryNode | undefined = node; n && !seen.has(n.id); n = tree.parentOf.get(n.id)) {
    seen.add(n.id);
    breadcrumb.unshift({ slug: n.slug, nameBn: n.nameBn, nameEn: n.nameEn });
  }
  const parent = tree.parentOf.get(node.id);
  return {
    ...node,
    parent: parent ? { slug: parent.slug, nameBn: parent.nameBn, nameEn: parent.nameEn } : null,
    breadcrumb,
  };
}
