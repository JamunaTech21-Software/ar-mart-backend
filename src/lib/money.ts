/**
 * Money is stored as integer poisha (1/100 Taka) and sent to clients as Taka numbers
 * (18000 → 180, 18050 → 180.5). The currency is always BDT.
 */
export const toTaka = (poisha: number): number => poisha / 100;
/** Taka from a form (at most two decimals) as poisha. */
export const toPoisha = (taka: number): number => Math.round(taka * 100);

/** Discount badge (-14%): whole percent off, or null when there is no real discount. */
export function discountPercent(price: number, compareAtPrice: number | null): number | null {
  if (compareAtPrice === null || compareAtPrice <= price || compareAtPrice <= 0) return null;
  const pct = Math.round((1 - price / compareAtPrice) * 100);
  return pct > 0 ? pct : null;
}
