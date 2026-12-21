import type { PrismaClient } from '../../../generated/prisma/client.js';

/** A few entries for the bell: the pending sample order, two low sizes and one waiting review. */
export async function seedSampleNotifications(prisma: PrismaClient): Promise<void> {
  if ((await prisma.adminNotification.count()) > 0) return;
  const [order, review, low] = await Promise.all([
    prisma.order.findFirst({ where: { status: 'PENDING' }, orderBy: { id: 'desc' } }),
    prisma.review.findFirst({ where: { status: 'PENDING' }, orderBy: { id: 'desc' } }),
    prisma.productVariant.findMany({
      where: { stock: { lte: prisma.productVariant.fields.lowStockThreshold } },
      orderBy: { stock: 'asc' },
      take: 2,
    }),
  ]);
  for (const v of low) {
    await prisma.adminNotification.create({
      data: {
        type: v.stock === 0 ? 'OUT_OF_STOCK' : 'LOW_STOCK',
        eventKey: `sample:stock:${String(v.id)}`,
        variantId: v.id,
        stock: v.stock,
      },
    });
  }
  if (review) {
    await prisma.adminNotification.create({
      data: { type: 'NEW_REVIEW', eventKey: `review:${String(review.id)}`, reviewId: review.id },
    });
  }
  if (order) {
    await prisma.adminNotification.create({
      data: { type: 'NEW_ORDER', eventKey: `order:${String(order.id)}`, orderId: order.id },
    });
  }
}
