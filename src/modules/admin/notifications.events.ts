import type { Prisma } from '../../generated/prisma/client.js';

/**
 * Writing notifications for the bell (PDF 12). Always call these inside the transaction of the event
 * itself: then there is exactly one notification per event, and none if the event is rolled back.
 */
type Tx = Prisma.TransactionClient;

export async function notifyNewOrder(
  tx: Pick<Tx, 'adminNotification'>,
  orderId: number,
): Promise<void> {
  await tx.adminNotification.create({
    data: { type: 'NEW_ORDER', eventKey: `order:${String(orderId)}`, orderId },
  });
}

export async function notifyNewReview(
  tx: Pick<Tx, 'adminNotification'>,
  reviewId: number,
): Promise<void> {
  await tx.adminNotification.create({
    data: { type: 'NEW_REVIEW', eventKey: `review:${String(reviewId)}`, reviewId },
  });
}

/** What to announce when stock goes from `before` to `after`: only the moment a limit is crossed. */
export function stockEvent(
  before: number,
  after: number,
  threshold: number,
): 'LOW_STOCK' | 'OUT_OF_STOCK' | null {
  if (after <= 0 && before > 0) return 'OUT_OF_STOCK';
  if (after <= threshold && before > threshold) return 'LOW_STOCK';
  return null;
}

/**
 * After an order took its stock. The transaction has changed (so locked) these rows: of two orders
 * at the same moment, exactly one sees the limit being crossed.
 */
export async function notifyStock(
  tx: Pick<Tx, 'adminNotification' | 'productVariant'>,
  orderId: number,
  lines: { variantId: number; taken: number }[],
): Promise<void> {
  const taken = new Map(lines.filter((l) => l.taken > 0).map((l) => [l.variantId, l.taken]));
  if (taken.size === 0) return;
  const variants = await tx.productVariant.findMany({
    where: { id: { in: [...taken.keys()] } },
    select: { id: true, stock: true, lowStockThreshold: true },
  });
  for (const v of variants) {
    const type = stockEvent(v.stock + (taken.get(v.id) ?? 0), v.stock, v.lowStockThreshold);
    if (type === null) continue;
    await tx.adminNotification.create({
      data: {
        type,
        eventKey: `stock:${String(v.id)}:order:${String(orderId)}`,
        variantId: v.id,
        stock: v.stock,
      },
    });
  }
}
