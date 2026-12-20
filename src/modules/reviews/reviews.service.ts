import type { PrismaClient } from '../../generated/prisma/client.js';
import { conflict } from '../../lib/http/errors.js';
import { activeCustomer } from '../account/profile.service.js';
import { notifyNewReview } from '../admin/notifications.events.js';
import { findShowableProductId } from '../catalog/product-detail.service.js';
import type { WriteReviewInput, WrittenReview } from './reviews.schemas.js';

type Db = Pick<PrismaClient, 'customer' | 'product' | 'review' | '$transaction'>;
const ALREADY = 'You have already reviewed this product';
const isDuplicate = (error: unknown) => (error as { code?: unknown } | null)?.code === 'P2002';

/**
 * A signed-in customer reviews a product once. Saved as PENDING: it shows on the product page, and
 * counts in the rating, only after approval in the admin (admin phase), so the product's
 * ratingAverage / reviewCount do not change here.
 */
export async function writeReview(
  db: Db,
  customerId: number,
  slug: string,
  input: WriteReviewInput,
): Promise<WrittenReview> {
  const customer = await activeCustomer(db, customerId);
  const productId = await findShowableProductId(db, slug);
  if (await db.review.findFirst({ where: { productId, customerId }, select: { id: true } })) {
    throw conflict(ALREADY);
  }
  try {
    const r = await db.$transaction(async (tx) => {
      const review = await tx.review.create({
        data: {
          productId,
          customerId,
          rating: input.rating,
          body: input.body,
          authorName: customer.name,
          status: 'PENDING',
        },
      });
      await notifyNewReview(tx, review.id);
      return review;
    });
    return {
      id: r.id,
      rating: r.rating,
      body: r.body,
      authorName: r.authorName,
      status: r.status,
      createdAt: r.createdAt.toISOString(),
    };
  } catch (error) {
    if (isDuplicate(error)) throw conflict(ALREADY); // two submits at once
    throw error;
  }
}
