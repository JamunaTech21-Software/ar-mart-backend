import { z } from 'zod';

const Entry = z.object({
  slug: z.string().meta({ example: 'chili-powder' }),
  updatedAt: z.iso.datetime().meta({ description: 'For <lastmod>' }),
});

export const SitemapSchema = z
  .object({
    products: z.array(Entry).meta({ description: 'Published products → /product/{slug}' }),
    categories: z.array(Entry).meta({ description: 'All categories → /category/{slug}' }),
  })
  .meta({ id: 'Sitemap' });

export type Sitemap = z.infer<typeof SitemapSchema>;
