import { z } from 'zod';

import { PaginationMetaSchema } from '../../docs/registry.js';
import { ORDER_STATUSES, PAYMENT_METHODS, PAYMENT_STATUSES } from '../checkout/checkout.schemas.js';
import { ChangeStatusBody, normalizeOrderNo } from './orders.schemas.js';

const blank = (v: unknown) => (typeof v === 'string' && v.trim() === '' ? undefined : v);
const optional = <T extends z.ZodType>(schema: T) => z.preprocess(blank, schema.optional());

export const ADMIN_ORDERS_PAGE_SIZE = 8;
export const MAX_EXPORT_ORDERS = 10_000;
export const MAX_SELECTED_ORDERS = 50;

/** The PDF 13 tabs. There is none for packed orders: "Confirmed" is everything to ship. */
export const TABS = {
  all: null,
  pending: ['PENDING'],
  confirmed: ['CONFIRMED', 'PACKED'],
  shipped: ['SHIPPED'],
  delivered: ['DELIVERED'],
  cancelled: ['CANCELLED'],
  returned: ['RETURNED'],
} as const;
export type Tab = keyof typeof TABS;
const TAB_NAMES = Object.keys(TABS) as [Tab, ...Tab[]];

const OrderFilters = z.object({
  tab: z.enum(TAB_NAMES).default('all'),
  q: optional(z.string().trim().max(100)).meta({
    description: 'Order number, phone, or words of the name',
    example: 'Rahima',
  }),
  period: z.enum(['all', 'today', '7d', '30d']).default('all').meta({
    description: 'Days in Bangladesh, today included. Ignored when `from` or `to` is sent',
  }),
  from: optional(z.iso.date()).meta({ description: 'First day, YYYY-MM-DD' }),
  to: optional(z.iso.date()).meta({ description: 'Last day, YYYY-MM-DD' }),
  payment: optional(z.enum(PAYMENT_METHODS)),
  paymentStatus: optional(z.enum(PAYMENT_STATUSES)),
  zone: optional(z.coerce.number().int().positive()).meta({
    description: 'Id from `meta.zones`',
    example: 1,
  }),
  unpaidCards: optional(z.enum(['true', 'false']).transform((v) => v === 'true')).meta({
    description:
      '`true`: only card orders never paid for (waiting or expired). They are never shown or counted otherwise',
  }),
});
const daysInOrder = {
  check: (q: { from?: string | undefined; to?: string | undefined }) =>
    q.from === undefined || q.to === undefined || q.from <= q.to,
  error: { path: ['to'], error: 'The last day is before the first day' },
};
export const AdminOrdersQuery = OrderFilters.extend({
  page: z.coerce.number().int().min(1).max(10_000).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(ADMIN_ORDERS_PAGE_SIZE),
}).refine(daysInOrder.check, daysInOrder.error);
export const OrderExportQuery = OrderFilters.refine(daysInOrder.check, daysInOrder.error);
export type OrderFilterInput = z.output<typeof OrderExportQuery>;

export const OrderNo = z.string().transform((v, ctx) => {
  const orderNo = normalizeOrderNo(v);
  if (orderNo !== null) return orderNo;
  ctx.addIssue({ code: 'custom', message: 'Not an order number, e.g. AR-10482' });
  return z.NEVER;
});
const OrderNos = z
  .array(OrderNo)
  .min(1, 'Choose at least one order')
  .max(MAX_SELECTED_ORDERS, `At most ${String(MAX_SELECTED_ORDERS)} orders at once`)
  .transform((all) => [...new Set(all)]);

export const InvoicesQuery = z.object({
  orderNos: z
    .string()
    .max(2000)
    .transform((v) => v.split(',').filter((x) => x.trim() !== ''))
    .pipe(OrderNos)
    .meta({ description: 'Separated by commas, at most 50', example: 'AR-10482,AR-10481' }),
});

const Reason = z.string().trim().min(3).max(300);
const REASON_HELP = 'Needed to cancel; also possible for returned. Staff only';
const needsReason = { path: ['reason'], error: 'Say why the order is cancelled' };

export const AdminStatusBody = z
  .object({
    from: z.enum(ORDER_STATUSES).meta({
      description: 'The status on the screen. If it changed meanwhile → 409',
      example: 'PENDING',
    }),
    status: ChangeStatusBody.shape.status.meta({ example: 'CONFIRMED' }),
    sendSms: z.boolean().meta({ description: 'The tick box "Send SMS to customer"' }),
    reason: Reason.optional().meta({
      description: REASON_HELP,
      example: 'Customer did not answer',
    }),
    restock: z.boolean().default(false).meta({
      description: 'Only with RETURNED: "Put items back in stock"',
    }),
  })
  .refine((b) => b.status !== 'CANCELLED' || b.reason !== undefined, needsReason)
  .refine((b) => !b.restock || b.status === 'RETURNED', {
    path: ['restock'],
    error: 'Only for returned orders',
  });

export const BulkOrdersBody = z
  .object({
    orderNos: OrderNos,
    action: z.enum(['confirm', 'cancel']),
    sendSms: z.boolean(),
    reason: Reason.optional().meta({ description: 'Needed to cancel. Staff only' }),
  })
  .refine((b) => b.action !== 'cancel' || b.reason !== undefined, needsReason);

const Names = { nameBn: z.string(), nameEn: z.string() };
const Status = z.enum(ORDER_STATUSES);

export const AdminOrderRowSchema = z
  .object({
    orderNo: z.string().meta({ example: 'AR-10482' }),
    receivedAt: z.iso.datetime().meta({
      description: 'For the date column. Card orders: when paid (never paid: when placed)',
    }),
    name: z.string().meta({ example: 'Rahima Akter' }),
    phone: z.string().meta({ example: '01712345678' }),
    thana: z.object(Names),
    district: z.object(Names),
    itemCount: z.number().int().meta({ description: 'Different products', example: 3 }),
    unitCount: z.number().int().meta({ description: 'All units together', example: 4 }),
    total: z.number().meta({ description: 'Taka', example: 798 }),
    paymentMethod: z.enum(PAYMENT_METHODS),
    paymentStatus: z.enum(PAYMENT_STATUSES),
    status: Status,
    nextStatuses: z.array(Status).meta({
      description: 'What the order can become now. Show Confirm / Cancel only if it is in here',
      example: ['CONFIRMED', 'PACKED', 'SHIPPED', 'DELIVERED', 'CANCELLED'],
    }),
    canSendToCourier: z.boolean().meta({
      description:
        'For "Send to courier": confirmed or packed. Pending orders must be confirmed first',
    }),
    codDue: z.number().meta({
      description: 'Taka: fill it in as COD amount. 0 for paid orders',
      example: 798,
    }),
  })
  .meta({ id: 'AdminOrderRow' });
export type AdminOrderRow = z.infer<typeof AdminOrderRowSchema>;

const count = z.number().int();
export const AdminOrdersMetaSchema = PaginationMetaSchema.extend({
  tabs: z
    .object({
      all: count,
      pending: count,
      confirmed: count,
      shipped: count,
      delivered: count,
      cancelled: count,
      returned: count,
    })
    .meta({ description: 'Numbers on the tabs, with the other filters applied' }),
  summary: z
    .object({
      newToday: count,
      awaitingConfirmation: count,
      toShip: count,
      cancelled7Days: count,
    })
    .meta({ description: 'The four cards: the whole shop, whatever the filters' }),
  zones: z
    .array(z.object({ id: z.number().int(), ...Names }))
    .meta({ description: 'For the zone filter' }),
}).meta({ id: 'AdminOrdersMeta' });

export const StatusChangedSchema = z
  .object({
    order: AdminOrderRowSchema,
    sms: z.enum(['SENT', 'FAILED', 'NONE']).meta({
      description:
        'FAILED: the status is saved, but the SMS was not sent. NONE: not asked for, or no SMS for this status (PACKED, RETURNED)',
    }),
  })
  .meta({ id: 'OrderStatusChanged' });

export const BulkOrdersResultSchema = z
  .object({
    done: z.array(z.string()).meta({ example: ['AR-10482'] }),
    failed: z.array(
      z.object({
        orderNo: z.string().meta({ example: 'AR-10479' }),
        reason: z.enum(['NOT_FOUND', 'NOT_POSSIBLE', 'JUST_CHANGED']).meta({
          description:
            'NOT_POSSIBLE: its status does not allow it. JUST_CHANGED: someone else was faster',
        }),
        status: Status.nullable(),
      }),
    ),
    smsFailed: z.array(z.string()).meta({ description: 'Changed, but the SMS was not sent' }),
  })
  .meta({ id: 'BulkOrdersResult' });
export type BulkOrdersResult = z.infer<typeof BulkOrdersResultSchema>;
