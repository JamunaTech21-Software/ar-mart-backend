import { z } from 'zod';

/** Admin dashboard (PDF 12, plan.md P9-BE-01 and 02). */

export const SALES_RANGES = [7, 14, 30] as const;
export const TOP_PRODUCTS = 5;
export const LOW_STOCK_ROWS = 5;
/** "Orders by status · this week": the last 7 Bangladesh days, today included. */
export const WEEK_DAYS = 7;
export const TOP_PRODUCT_DAYS = 30;

export const SalesQuery = z.object({
  days: z.coerce
    .number()
    .int()
    .refine((d) => (SALES_RANGES as readonly number[]).includes(d), 'Use 7, 14 or 30')
    .default(14)
    .meta({ description: '7D, 14D or 30D', example: 14 }),
});

const Taka = z.number().meta({ description: 'Taka' });
const Compare = z.object({
  today: Taka,
  yesterday: Taka.meta({ description: 'Yesterday up to the same time of day' }),
  changePercent: z
    .number()
    .nullable()
    .meta({ description: 'One decimal; null when yesterday was 0', example: 12.4 }),
});

export const DashboardSchema = z
  .object({
    date: z.iso.date().meta({ description: "Today's date in Bangladesh", example: '2026-12-10' }),
    sales: Compare,
    orders: z.object({
      today: z.number().int(),
      yesterday: z.number().int(),
      change: z.number().int().meta({ example: 8 }),
    }),
    pendingOrders: z.number().int().meta({ description: '"needs confirmation", all days' }),
    lowStock: z.object({
      items: z
        .number()
        .int()
        .meta({ description: 'Sizes at or below their low-stock number, sold out included' }),
      outOfStock: z.number().int(),
      threshold: z
        .number()
        .int()
        .meta({ description: 'The usual low-stock number, for "below 20 units"' }),
    }),
    ordersByStatus: z.object({
      from: z.iso.date(),
      to: z.iso.date(),
      PENDING: z.number().int(),
      CONFIRMED: z.number().int().meta({ description: 'Confirmed and packed' }),
      SHIPPED: z.number().int(),
      DELIVERED: z.number().int(),
      CANCELLED: z.number().int(),
    }),
    topProducts: z.array(
      z.object({
        productId: z.number().int().nullable(),
        variantId: z.number().int().nullable(),
        nameBn: z.string(),
        nameEn: z.string(),
        sizeBn: z.string(),
        sizeEn: z.string(),
        imageUrl: z.string().nullable(),
        unitsSold: z.number().int(),
      }),
    ),
    lowStockList: z.array(
      z.object({
        productId: z.number().int(),
        variantId: z.number().int(),
        nameBn: z.string(),
        nameEn: z.string(),
        sizeBn: z.string(),
        sizeEn: z.string(),
        stock: z.number().int().meta({ description: '0 or less = "Out of stock"' }),
        threshold: z.number().int(),
      }),
    ),
  })
  .meta({ id: 'AdminDashboard' });

export const SalesDaySchema = z
  .object({ date: z.iso.date(), orders: z.number().int(), sales: Taka })
  .meta({ id: 'AdminSalesDay' });
