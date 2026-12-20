import { z } from 'zod';

import { toTaka } from '../../lib/money.js';
import type { NotificationRow } from './notifications.repository.js';

export const NotificationsQuery = z.object({
  page: z.coerce.number().int().min(1).max(1000).default(1),
  limit: z.coerce.number().int().min(1).max(50).default(10),
});

export const ReadNotificationsBody = z.object({
  ids: z
    .array(z.number().int().positive())
    .min(1)
    .max(100)
    .optional()
    .meta({ description: 'Leave out to mark everything as read', example: [12, 13] }),
});

export const CountsSchema = z
  .object({
    pendingOrders: z
      .number()
      .int()
      .meta({ description: 'Orange badge at "Orders" in the sidebar', example: 12 }),
    unreadNotifications: z.number().int().meta({ description: 'Number on the bell', example: 5 }),
  })
  .meta({ id: 'AdminCounts' });

const product = {
  productId: z.number().int(),
  nameBn: z.string().meta({ example: 'জিরা গুঁড়া' }),
  nameEn: z.string().meta({ example: 'Cumin Powder' }),
};
export const NotificationSchema = z
  .object({
    id: z.number().int(),
    type: z.enum(['NEW_ORDER', 'LOW_STOCK', 'OUT_OF_STOCK', 'NEW_REVIEW']),
    isRead: z.boolean().meta({ description: 'By the signed-in staff member' }),
    createdAt: z.iso.datetime(),
    order: z
      .object({
        orderNo: z.string().meta({ example: 'AR-10482' }),
        customerName: z.string().meta({ example: 'Rahima Akter' }),
        total: z.number().meta({ description: 'Taka', example: 798 }),
      })
      .nullable()
      .meta({ description: 'NEW_ORDER' }),
    stock: z
      .object({
        ...product,
        labelBn: z.string().meta({ example: '২৫০ গ্রাম' }),
        labelEn: z.string().meta({ example: '250g' }),
        sku: z.string().meta({ example: 'AM-SP-003' }),
        left: z.number().int().meta({ description: 'Units left at that moment', example: 18 }),
      })
      .nullable()
      .meta({ description: 'LOW_STOCK and OUT_OF_STOCK' }),
    review: z
      .object({
        id: z.number().int(),
        ...product,
        rating: z.number().int().meta({ example: 5 }),
        authorName: z.string().meta({ example: 'Rahima Akter' }),
      })
      .nullable()
      .meta({ description: 'NEW_REVIEW' }),
  })
  .meta({ id: 'AdminNotification', description: 'Exactly one of order, stock and review is set' });

const productOf = (p: { id: number; nameBn: string; nameEn: string }) => ({
  productId: p.id,
  nameBn: p.nameBn,
  nameEn: p.nameEn,
});

export const toNotification = (n: NotificationRow): z.infer<typeof NotificationSchema> => ({
  id: n.id,
  type: n.type,
  isRead: n.reads.length > 0,
  createdAt: n.createdAt.toISOString(),
  order: n.order && {
    orderNo: n.order.orderNo ?? '',
    customerName: n.order.name,
    total: toTaka(n.order.total),
  },
  stock: n.variant && {
    ...productOf(n.variant.product),
    labelBn: n.variant.labelBn,
    labelEn: n.variant.labelEn,
    sku: n.variant.sku,
    left: n.stock ?? 0,
  },
  review: n.review && {
    id: n.review.id,
    ...productOf(n.review.product),
    rating: n.review.rating,
    authorName: n.review.authorName,
  },
});
