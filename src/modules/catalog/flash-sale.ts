import { z } from 'zod';

import type { Prisma } from '../../generated/prisma/client.js';
import { discountPercent, toTaka } from '../../lib/money.js';

/**
 * The running flash-sale price of a variant, for product cards, lists and the product page. Same
 * rule as the cart (cart/pricing.ts): the sale that ends first counts, and only while units are
 * left in it and it is cheaper than the normal price. So the price shown is the price charged.
 */

export const FlashSalePriceSchema = z
  .object({
    salePrice: z.number().meta({ description: 'Taka', example: 165 }),
    discountPercent: z
      .number()
      .int()
      .nullable()
      .meta({ description: 'Against `price`', example: 8 }),
    endsAt: z.iso.datetime(),
    soldPercent: z.number().int().meta({ example: 65 }),
  })
  .nullable()
  .meta({
    description:
      'Set while this variant is in a running flash sale with units left: show `salePrice`, with `price` struck through',
  });

/** Prisma args for a variant's running sale items, the one ending first at the front. */
export const runningSaleItems = (now: Date) =>
  ({
    where: { flashSale: { isActive: true, startsAt: { lte: now }, endsAt: { gt: now } } },
    select: {
      salePrice: true,
      quantityLimit: true,
      soldCount: true,
      flashSale: { select: { endsAt: true } },
    },
    orderBy: { flashSale: { endsAt: 'asc' } },
  }) satisfies Prisma.ProductVariant$flashSaleItemsArgs;

export interface SaleItem {
  salePrice: number;
  quantityLimit: number;
  soldCount: number;
  flashSale: { endsAt: Date };
}

/** The sale item whose price is charged now, or null. `items`: running sales, first to end first. */
export function chargedSale(price: number, items: readonly SaleItem[]): SaleItem | null {
  const item = items[0];
  return item && item.soldCount < item.quantityLimit && item.salePrice < price ? item : null;
}

export function flashSalePrice(
  price: number,
  items: readonly SaleItem[],
): z.infer<typeof FlashSalePriceSchema> {
  const item = chargedSale(price, items);
  return (
    item && {
      salePrice: toTaka(item.salePrice),
      discountPercent: discountPercent(item.salePrice, price),
      endsAt: item.flashSale.endsAt.toISOString(),
      soldPercent: Math.min(100, Math.round((item.soldCount / item.quantityLimit) * 100)),
    }
  );
}

/** The variant with the price charged now, so filters and sorting agree with the card. */
export function atChargedPrice<
  T extends { price: number; compareAtPrice: number | null; flashSaleItems: readonly SaleItem[] },
>({ flashSaleItems, ...v }: T): Omit<T, 'flashSaleItems'> {
  const sale = chargedSale(v.price, flashSaleItems);
  return sale ? { ...v, price: sale.salePrice, compareAtPrice: v.price } : v;
}
