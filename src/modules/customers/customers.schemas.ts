import { z } from 'zod';

import { PaginationMetaSchema } from '../../docs/registry.js';
import { PhoneSchema } from '../../lib/phone.js';
import { AdminOrderRowSchema } from '../orders/admin-orders.schemas.js';

/** Customers of the admin (PDF 18, plan.md P8-BE-01 to 03). A customer is a phone number. */

const blank = (v: unknown) => (typeof v === 'string' && v.trim() === '' ? undefined : v);
const optional = <T extends z.ZodType>(schema: T) => z.preprocess(blank, schema.optional());

export const CUSTOMERS_PAGE_SIZE = 20;
export const MAX_EXPORT_CUSTOMERS = 10_000;
export const MAX_SMS_RECIPIENTS = 500;
export const MAX_SMS_LENGTH = 480;

/** Worked out from the orders, never stored. Defaults until the client decides (open question 19). */
export const SEGMENT_RULES = {
  returnedOrders: 2,
  /** Orders that were not cancelled. */
  vipOrders: 8,
  /** ৳7,500 of delivered orders, in poisha. */
  vipSpentPoisha: 750_000,
  /** New: fewer orders than this, or the first order within `newDays`. */
  repeatOrders: 2,
  newDays: 30,
} as const;
export const SEGMENTS = ['NEW', 'REPEAT', 'VIP', 'RETURNS'] as const;
export type Segment = (typeof SEGMENTS)[number];

/** The same order of checks as the SQL of customers.repository.ts. */
export function segmentOf(
  c: { orders: number; spentPoisha: number; returned: number; firstAt: Date },
  now: Date,
): Segment {
  const r = SEGMENT_RULES;
  if (c.returned >= r.returnedOrders) return 'RETURNS';
  if (c.orders >= r.vipOrders || c.spentPoisha >= r.vipSpentPoisha) return 'VIP';
  if (c.orders < r.repeatOrders || c.firstAt >= newSince(now)) return 'NEW';
  return 'REPEAT';
}

/** Customers whose first order is from this moment on are new. */
export const newSince = (now: Date) => new Date(now.getTime() - SEGMENT_RULES.newDays * 86_400_000);

const CustomerFilters = z.object({
  q: optional(z.string().trim().max(100)).meta({
    description: 'Name, phone or email, from any order of the customer or the account email',
    example: 'Rahima',
  }),
  district: optional(z.coerce.number().int().positive()).meta({
    description: 'District of the last order (ids from GET /locations)',
    example: 47,
  }),
  segment: optional(z.enum(SEGMENTS)).meta({
    description:
      'RETURNS ("Returned twice"): 2 or more returned orders; VIP: 8 or more orders or ৳7,500 delivered; NEW: fewer than 2 orders or the first order in the last 30 days; REPEAT: everyone else. Checked in this order, so each customer has one',
  }),
});
export type CustomerFilter = z.output<typeof CustomerFilters>;
export const CustomersQuery = CustomerFilters.extend({
  page: z.coerce.number().int().min(1).max(10_000).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(CUSTOMERS_PAGE_SIZE),
});
export const CustomerExportQuery = CustomerFilters;
export const CustomerPhoneParams = z.object({ phone: PhoneSchema });

const Place = z.object({ id: z.number().int(), nameBn: z.string(), nameEn: z.string() });

export const CustomerRowSchema = z
  .object({
    phone: z.string().meta({ example: '01712345678' }),
    name: z.string().meta({ example: 'Rahima Akter', description: 'From the last order' }),
    email: z.string().nullable().meta({ description: 'The last one given in an order' }),
    district: Place.meta({ description: 'Of the last order' }),
    orders: z.number().int().meta({ description: 'Orders not cancelled', example: 4 }),
    totalSpent: z.number().meta({ description: 'Delivered orders, Taka', example: 3120 }),
    returned: z.number().int().meta({ description: 'Returned orders' }),
    firstOrderAt: z.iso.datetime(),
    lastOrderAt: z.iso.datetime(),
    segment: z.enum(SEGMENTS),
    hasAccount: z.boolean(),
    blocked: z.boolean().meta({ description: 'The account is blocked' }),
  })
  .meta({ id: 'AdminCustomerRow' });
export type CustomerRow = z.infer<typeof CustomerRowSchema>;

export const CustomerKpisSchema = z
  .object({
    totalCustomers: z.number().int().meta({ example: 3482 }),
    newThisMonth: z.number().int().meta({
      description: 'First order in this month (Bangladesh time)',
      example: 214,
    }),
    repeatRate: z.number().int().meta({
      description: 'Percent of customers with 2 or more orders',
      example: 38,
    }),
    averageOrderValue: z.number().meta({ description: 'Delivered orders, Taka', example: 742 }),
  })
  .meta({ id: 'AdminCustomerKpis', description: 'The four cards; the same for every filter' });

export const CustomersMetaSchema = PaginationMetaSchema.extend({ kpis: CustomerKpisSchema });

export const CustomerPageSchema = z
  .object({
    customer: CustomerRowSchema,
    averageOrderValue: z.number().meta({ description: 'Delivered orders, Taka' }),
    lastAddress: z.object({
      division: Place,
      district: Place,
      thana: Place,
      addressLine: z.string(),
    }),
    account: z
      .object({
        id: z.number().int(),
        name: z.string(),
        email: z.string().nullable(),
        status: z.enum(['ACTIVE', 'BLOCKED']),
        createdAt: z.iso.datetime(),
        lastLoginAt: z.iso.datetime().nullable(),
        statusChangedAt: z.iso.datetime().nullable(),
        statusChangedBy: z.string().nullable().meta({ description: 'Staff name' }),
        addresses: z.array(
          z.object({
            id: z.number().int(),
            label: z.string(),
            recipientName: z.string(),
            phone: z.string(),
            division: Place,
            district: Place,
            thana: Place,
            addressLine: z.string(),
            isDefault: z.boolean(),
          }),
        ),
      })
      .nullable()
      .meta({ description: 'null: guest only, so there is nothing to block' }),
    orders: z.array(AdminOrderRowSchema).meta({ description: 'Newest first, at most 200' }),
    orderCount: z.number().int().meta({ description: 'All orders, cancelled ones too' }),
  })
  .meta({ id: 'AdminCustomerPage' });

export const BlockCustomerBody = z.object({
  blocked: z.boolean().meta({ description: 'true: block the account; false: unblock it' }),
});

const SmsText = z
  .string()
  .trim()
  .min(1, 'Write the message')
  .max(MAX_SMS_LENGTH, `Use at most ${String(MAX_SMS_LENGTH)} characters`)
  .meta({ example: 'AR Mart: 10% off all spices until Friday with code ARMART10.' });

export const CustomerSmsBody = z
  .object({
    text: SmsText,
    phones: z
      .array(PhoneSchema)
      .min(1)
      .max(MAX_SMS_RECIPIENTS)
      .optional()
      .meta({ description: 'The ticked customers' }),
    filter: CustomerFilters.optional().meta({
      description: 'Or everyone of the current filter (q, district, segment); {} = all customers',
    }),
  })
  .refine((b) => (b.phones === undefined) !== (b.filter === undefined), {
    error: 'Send either phones or filter',
    path: ['phones'],
  });

export const CustomerSmsResultSchema = z
  .object({
    recipients: z.number().int().meta({ description: 'Different numbers that were asked for' }),
    sent: z.number().int(),
    failed: z.number().int(),
    skipped: z.number().int().meta({
      description: 'Not sent: blocked accounts and numbers that are not customers',
    }),
    parts: z.number().int().meta({ description: 'SMS parts per message' }),
  })
  .meta({ id: 'AdminCustomerSmsResult' });

/**
 * SMS parts: 160 characters for plain Latin text (153 each when longer), 70 for Bangla and other
 * Unicode (67 each when longer).
 */
export function smsParts(text: string): number {
  // SMS count UTF-16 units (UCS-2), the same as String.length.
  const length = text.length;
  // eslint-disable-next-line no-control-regex
  const plain = /^[\x00-\x7F]*$/.test(text);
  const [one, many] = plain ? [160, 153] : [70, 67];
  return length <= one ? 1 : Math.ceil(length / many);
}
