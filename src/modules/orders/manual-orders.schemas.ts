import { z } from 'zod';

import { PhoneSchema } from '../../lib/phone.js';
import { Name } from '../auth/auth.schemas.js';
import { CartSchema } from '../cart/cart.schemas.js';
import { MAX_LINES } from '../cart/cart.service.js';
import { MAX_LINE_QUANTITY } from '../cart/pricing.js';
import { OrderSchema, ZoneSchema } from '../checkout/checkout.schemas.js';
import { AdminOrderPageSchema } from './admin-order-page.schemas.js';

const id = z.number().int().min(1);

const Items = z
  .array(
    z.object({
      variantId: id.meta({
        description: 'A size: `sizes[].id` of GET /admin/products?status=PUBLISHED&q=',
        example: 2,
      }),
      quantity: z.number().int().min(1).max(MAX_LINE_QUANTITY).meta({ example: 2 }),
    }),
  )
  .min(1, 'Add at least one product')
  .max(MAX_LINES, `At most ${String(MAX_LINES)} different items`)
  .superRefine((items, ctx) => {
    const seen = new Set<number>();
    items.forEach((item, i) => {
      if (seen.has(item.variantId)) {
        const message = 'This size is in the list twice';
        ctx.addIssue({ code: 'custom', path: [i, 'variantId'], message });
      }
      seen.add(item.variantId);
    });
  });
const CouponCode = z
  .string()
  .trim()
  .max(40)
  .transform((v) => (v === '' ? undefined : v.toUpperCase()))
  .optional()
  .meta({ example: 'ARMART10' });

export const LookupQuery = z.object({ phone: PhoneSchema });

export const ManualQuoteBody = z.object({
  items: Items,
  thanaId: id.optional().meta({
    description: 'Once chosen: gives the zone and the delivery charge',
    example: 1003,
  }),
  couponCode: CouponCode,
  phone: PhoneSchema.optional().meta({
    description: 'Once complete: checks whether this customer used the coupon before',
  }),
});

export const ManualOrderBody = z.object({
  checkoutId: z.uuid().meta({
    description:
      'Made once when the page opens (crypto.randomUUID()); sending it again returns the same order',
  }),
  name: Name.meta({ example: 'Rahima Akter' }),
  phone: PhoneSchema,
  address: z.object({
    divisionId: id.meta({ example: 6 }),
    districtId: id.meta({ example: 47 }),
    thanaId: id.meta({ example: 1003 }),
    addressLine: z
      .string()
      .trim()
      .min(5, 'Enter the house, road and area')
      .max(255)
      .meta({ example: 'House 12, Road 5' }),
  }),
  items: Items,
  couponCode: CouponCode,
  note: z.string().trim().max(500).optional().meta({
    description: "The customer's wish. The customer can see it; for staff only, add a note later",
    example: 'Please deliver after 5 pm',
  }),
  expectedTotal: z.number().min(0).meta({
    description: '`cart.summary.total` on the screen (Taka); a different total → 409',
    example: 798,
  }),
  confirm: z.boolean().meta({ description: '"Confirm at once": the order starts as Confirmed' }),
  sendSms: z.boolean().meta({ description: 'SMS "is confirmed", or "is placed" without confirm' }),
});

export const CustomerLookupSchema = z
  .object({
    phone: z.string().meta({ example: '01712345678' }),
    customerId: z.number().int().nullable().meta({ description: 'null: no account' }),
    name: z.string().nullable().meta({ example: 'Rahima Akter' }),
    address: OrderSchema.shape.address.nullable().meta({
      description: 'Of the last order, else the default address of the account',
    }),
    orderCount: z.number().int().meta({ example: 4 }),
  })
  .meta({ id: 'CustomerLookup', description: 'A new number: name and address are null' });

export const ManualQuoteSchema = z.object({ zone: ZoneSchema.nullable(), cart: CartSchema }).meta({
  id: 'ManualOrderQuote',
  description:
    'Like the checkout quote. `items[].id` is the size id. `couponRemoved`: the code does not work, with the reason',
});

export const ManualOrderCreatedSchema = z
  .object({ order: AdminOrderPageSchema, sms: z.enum(['SENT', 'FAILED', 'NONE']) })
  .meta({ id: 'ManualOrderCreated' });
