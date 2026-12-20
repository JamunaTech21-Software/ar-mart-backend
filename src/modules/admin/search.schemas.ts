import { z } from 'zod';

export const AdminSearchQuery = z.object({
  q: z
    .string()
    .trim()
    .min(2, 'Type at least 2 characters')
    .max(100)
    .meta({ description: 'Order number, name, phone, email or SKU', example: 'AR-10482' }),
});

export const AdminSearchSchema = z
  .object({
    orders: z.array(
      z.object({
        orderNo: z.string().meta({ example: 'AR-10482' }),
        customerName: z.string().meta({ example: 'Rahima Akter' }),
        phone: z.string().meta({ example: '01712345678' }),
        total: z.number().meta({ description: 'Taka', example: 798 }),
        status: z.enum([
          'AWAITING_PAYMENT',
          'PENDING',
          'CONFIRMED',
          'PACKED',
          'SHIPPED',
          'DELIVERED',
          'CANCELLED',
          'RETURNED',
        ]),
        createdAt: z.iso.datetime(),
      }),
    ),
    products: z.array(
      z.object({
        id: z.number().int(),
        nameBn: z.string().meta({ example: 'মরিচ গুঁড়া' }),
        nameEn: z.string().meta({ example: 'Chili Powder' }),
        sku: z
          .string()
          .nullable()
          .meta({ description: 'The size that was searched for, else the default size' }),
        imageUrl: z.url().nullable(),
        status: z.enum(['DRAFT', 'PUBLISHED']),
      }),
    ),
    customers: z.array(
      z.object({
        id: z.number().int(),
        name: z.string().meta({ example: 'Rahima Akter' }),
        phone: z.string().nullable(),
        email: z.string().nullable(),
      }),
    ),
  })
  .meta({ id: 'AdminSearchResult', description: 'At most 5 of each, best match first' });
