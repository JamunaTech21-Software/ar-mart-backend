import type { PrismaClient } from '../../generated/prisma/client.js';
import { SHOWABLE_PRODUCT } from '../catalog/product-summary.js';
import type { Sitemap } from './seo.schemas.js';

/** Everything the frontend's sitemap.xml lists: public product and category pages. */
export async function getSitemap(db: Pick<PrismaClient, 'product' | 'category'>): Promise<Sitemap> {
  const [products, categories] = await Promise.all([
    db.product.findMany({
      where: SHOWABLE_PRODUCT,
      select: { slug: true, updatedAt: true },
      orderBy: { id: 'asc' },
    }),
    db.category.findMany({
      select: { slug: true, updatedAt: true },
      orderBy: [{ sortOrder: 'asc' }, { id: 'asc' }],
    }),
  ]);
  const entry = (r: { slug: string; updatedAt: Date }) => ({
    slug: r.slug,
    updatedAt: r.updatedAt.toISOString(),
  });
  return { products: products.map(entry), categories: categories.map(entry) };
}
