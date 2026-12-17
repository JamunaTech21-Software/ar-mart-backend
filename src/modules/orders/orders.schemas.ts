import { z } from 'zod';

import { PhoneSchema } from '../../lib/phone.js';
import { OrderSchema } from '../checkout/checkout.schemas.js';
import { STEP_STATES, TIMELINE_STEPS } from './order-progress.js';

/** "#AR-10480", "ar 10480", "10480" → "AR-10480"; anything else → null. */
export function normalizeOrderNo(input: string): string | null {
  const digits = /^#?(?:AR-?)?(\d{5,10})$/.exec(input.replace(/\s/g, '').toUpperCase())?.[1];
  return digits === undefined ? null : `AR-${digits}`;
}

export const TrackOrderBody = z.object({
  orderNo: z
    .string()
    .max(30)
    .transform((value, ctx) => {
      const orderNo = normalizeOrderNo(value);
      if (orderNo === null) {
        ctx.addIssue({ code: 'custom', message: 'Enter your order number, e.g. AR-10480' });
        return z.NEVER;
      }
      return orderNo;
    })
    .meta({ description: '#AR-10480, AR-10480 or 10480', example: '#AR-10480' }),
  phone: PhoneSchema.meta({ example: '01812345678' }),
});

export const OrderProgressSchema = z
  .object({
    receivedAt: z.iso.datetime().meta({
      description: 'When the order was received (card orders: when it was paid)',
      example: '2026-12-10T05:05:00.000Z',
    }),
    expectedDeliveryOn: z.iso.date().nullable().meta({
      description:
        'A date in Bangladesh. null: hide it (not paid yet, delivered, cancelled, returned, or with a pre-order item)',
      example: '2026-12-11',
    }),
    courier: z
      .object({
        name: z.string().nullable().meta({ example: 'Delivery partner' }),
        trackingCode: z.string().nullable().meta({ example: 'CN-88213' }),
      })
      .nullable()
      .meta({ description: 'Once the parcel is with the courier, if known' }),
    timeline: z
      .array(
        z.object({
          step: z.enum(TIMELINE_STEPS).meta({ example: 'SHIPPED' }),
          state: z
            .enum(STEP_STATES)
            .meta({ description: 'DONE green, CURRENT orange, UPCOMING grey', example: 'CURRENT' }),
          at: z.iso
            .datetime()
            .nullable()
            .meta({ description: 'null: not reached yet (or skipped)' }),
        }),
      )
      .meta({
        description:
          'PLACED, CONFIRMED, PACKED, SHIPPED, DELIVERED in this order. Cancelled / returned: the steps it went through, then CANCELLED / RETURNED',
      }),
  })
  .meta({ id: 'OrderProgress', description: 'Where the order is (PDF 06, 07)' });
export type OrderProgressDto = z.infer<typeof OrderProgressSchema>;

export const OrderDetailSchema = z
  .object({ order: OrderSchema, progress: OrderProgressSchema })
  .meta({ id: 'OrderDetail' });

/** Public: no name, phone, email, address, zone, coupon or note. */
export const TrackedOrderSchema = z
  .object({
    order: OrderSchema.pick({
      orderNo: true,
      status: true,
      paymentStatus: true,
      paymentMethod: true,
      createdAt: true,
      items: true,
      subtotal: true,
      discount: true,
      deliveryCharge: true,
      total: true,
    }),
    progress: OrderProgressSchema,
  })
  .meta({ id: 'TrackedOrder' });
export type TrackedOrderDto = z.infer<typeof TrackedOrderSchema>;

export const ChangeStatusBody = z
  .object({
    status: z
      .enum(['CONFIRMED', 'PACKED', 'SHIPPED', 'DELIVERED', 'CANCELLED', 'RETURNED'])
      .meta({ example: 'SHIPPED' }),
    courierName: z.string().trim().min(1).max(80).optional().meta({ example: 'Delivery partner' }),
    trackingCode: z.string().trim().min(1).max(60).optional().meta({ example: 'CN-88213' }),
  })
  .refine(
    (b) => b.status === 'SHIPPED' || (b.courierName === undefined && b.trackingCode === undefined),
    { path: ['courierName'], error: 'Courier details go with status SHIPPED' },
  );
export type ChangeStatusInput = z.output<typeof ChangeStatusBody>;
