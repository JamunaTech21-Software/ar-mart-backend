import type { Prisma } from '../../generated/prisma/client.js';

/**
 * A cancelled order gives back its stock, flash-sale units and coupon use. Call it once, in the
 * transaction that moves the order to CANCELLED, after its row was updated (and so locked).
 */
export async function giveBack(tx: Prisma.TransactionClient, orderId: number): Promise<void> {
  const items = await tx.orderItem.findMany({
    where: { orderId },
    orderBy: { variantId: 'asc' }, // same lock order as placing orders
    select: { variantId: true, stockTaken: true, flashSaleItemId: true, quantity: true },
  });
  for (const i of items) {
    if (i.variantId !== null && i.stockTaken > 0) {
      await tx.productVariant.updateMany({
        where: { id: i.variantId },
        data: { stock: { increment: i.stockTaken } },
      });
    }
    if (i.flashSaleItemId !== null) {
      await tx.$executeRaw`UPDATE flash_sale_items
        SET soldCount = GREATEST(CAST(soldCount AS SIGNED) - ${i.quantity}, 0) WHERE id = ${i.flashSaleItemId}`;
    }
  }
  const use = await tx.couponRedemption.findUnique({
    where: { orderId },
    select: { id: true, couponId: true },
  });
  if (use) {
    await tx.couponRedemption.delete({ where: { id: use.id } });
    await tx.$executeRaw`UPDATE coupons
      SET usedCount = GREATEST(CAST(usedCount AS SIGNED) - 1, 0) WHERE id = ${use.couponId}`;
  }
}

/**
 * Puts the items of a returned order back into stock: the units it took, in the same lock order.
 * Call it once, in the transaction that moves the order to RETURNED. Sizes deleted since are skipped.
 */
export async function restock(tx: Prisma.TransactionClient, orderId: number): Promise<void> {
  const items = await tx.orderItem.findMany({
    where: { orderId, stockTaken: { gt: 0 }, variantId: { not: null } },
    orderBy: { variantId: 'asc' },
    select: { variantId: true, stockTaken: true },
  });
  for (const i of items) {
    if (i.variantId === null) continue;
    await tx.productVariant.updateMany({
      where: { id: i.variantId },
      data: { stock: { increment: i.stockTaken } },
    });
  }
}
