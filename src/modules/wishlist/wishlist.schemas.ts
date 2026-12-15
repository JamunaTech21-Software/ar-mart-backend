import { z } from 'zod';

export const WishlistQuerySchema = z.object({
  page: z.coerce.number().int().min(1).max(1000).default(1),
  limit: z.coerce.number().int().min(1).max(48).default(24),
});

export const WishlistProductParams = z.object({
  productId: z.coerce.number().int().min(1).meta({ description: 'ProductSummary.id', example: 1 }),
});

export const WishlistIdsSchema = z
  .object({
    productIds: z.array(z.number().int()).meta({
      description: 'Products in the wishlist, newest first: fill the heart icons',
      example: [3, 1],
    }),
    count: z.number().int().meta({ description: 'For the header wishlist badge', example: 2 }),
  })
  .meta({ id: 'WishlistIds' });

export const WishlistStateSchema = z
  .object({
    productId: z.number().int().meta({ example: 1 }),
    inWishlist: z.boolean(),
    count: z.number().int().meta({ description: 'New header badge count', example: 3 }),
  })
  .meta({ id: 'WishlistState' });
export type WishlistState = z.infer<typeof WishlistStateSchema>;
