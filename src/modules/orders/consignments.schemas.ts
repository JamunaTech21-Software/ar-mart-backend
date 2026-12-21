import { z } from 'zod';

import { ORDER_STATUSES } from '../checkout/checkout.schemas.js';
import { AdminOrderPageSchema } from './admin-order-page.schemas.js';
import { MAX_SELECTED_ORDERS, OrderNo } from './admin-orders.schemas.js';
import { COURIER_CODES, COURIERS, type CourierCode } from './couriers.js';

const TrackingCode = z
  .preprocess(
    (v) => (typeof v === 'string' && v.trim() === '' ? undefined : v),
    z
      .string()
      .trim()
      .min(3, 'This code is too short')
      .max(40, 'This code is too long')
      .regex(/^[A-Za-z0-9][A-Za-z0-9_/-]*$/, 'Only letters, numbers and - _ /')
      .optional(),
  )
  .meta({
    description: 'From the parcel label. Needed if the courier has `needsTrackingCode`',
    example: 'CN-88213',
  });
const CodAmount = z.number().min(0).max(10_000_000).multipleOf(0.01).meta({
  description:
    'Taka the courier collects. Fill in `codDue`; less if part was paid in advance, never more',
  example: 798,
});
const CourierField = z.enum(COURIER_CODES).meta({ description: 'From GET /admin/couriers' });

/** What is wrong with the code for this courier; null = fine. */
function codeProblem(courier: CourierCode, code: string | undefined): string | null {
  const { name, needsTrackingCode } = COURIERS[courier];
  if (needsTrackingCode && code === undefined) return `Enter the tracking code of ${name}`;
  if (!needsTrackingCode && code !== undefined) return `${name} has no tracking code`;
  return null;
}

const Parcel = z.object({
  courier: CourierField,
  trackingCode: TrackingCode,
  codAmount: CodAmount,
});
type ParcelInput = z.output<typeof Parcel>;
const checkCode = (b: ParcelInput, ctx: z.RefinementCtx) => {
  const message = codeProblem(b.courier, b.trackingCode);
  if (message !== null) ctx.addIssue({ code: 'custom', path: ['trackingCode'], message });
};

const SendSms = z.boolean().meta({ description: 'The SMS "on its way", with courier and code' });

export const CreateConsignmentBody = Parcel.extend({ sendSms: SendSms }).superRefine(checkCode);
export const EditConsignmentBody = Parcel.superRefine(checkCode);

export const BulkConsignmentsBody = z
  .object({
    courier: CourierField,
    sendSms: SendSms,
    orders: z
      .array(z.object({ orderNo: OrderNo, trackingCode: TrackingCode, codAmount: CodAmount }))
      .min(1, 'Choose at least one order')
      .max(MAX_SELECTED_ORDERS, `At most ${String(MAX_SELECTED_ORDERS)} orders at once`),
  })
  .superRefine((b, ctx) => {
    const orderNos = new Set<string>();
    const codes = new Set<string>();
    b.orders.forEach((o, i) => {
      const issue = (field: string, message: string) => {
        ctx.addIssue({ code: 'custom', path: ['orders', i, field], message });
      };
      if (orderNos.has(o.orderNo)) issue('orderNo', 'This order is in the list twice');
      orderNos.add(o.orderNo);
      const problem = codeProblem(b.courier, o.trackingCode);
      if (problem !== null) issue('trackingCode', problem);
      // MySQL compares codes without looking at upper and lower case, so do the same here.
      const code = o.trackingCode?.toUpperCase();
      if (code === undefined) return;
      if (codes.has(code)) issue('trackingCode', 'This code is in the list twice');
      codes.add(code);
    });
  });

export const CouriersSchema = z
  .array(
    z.object({
      code: z.enum(COURIER_CODES),
      name: z.string().meta({ example: 'Steadfast' }),
      needsTrackingCode: z.boolean().meta({ description: 'false: hide the tracking code field' }),
    }),
  )
  .meta({ id: 'Couriers' });

export const ConsignmentCreatedSchema = z
  .object({ order: AdminOrderPageSchema, sms: z.enum(['SENT', 'FAILED', 'NONE']) })
  .meta({ id: 'ConsignmentCreated' });

export const CONSIGNMENT_PROBLEMS = [
  'NOT_FOUND',
  'NOT_CONFIRMED',
  'ALREADY_SENT',
  'NOT_POSSIBLE',
  'COD_TOO_HIGH',
  'CODE_USED',
  'JUST_CHANGED',
] as const;

export const BulkConsignmentsResultSchema = z
  .object({
    done: z.array(z.string()).meta({ example: ['AR-10481'] }),
    failed: z.array(
      z.object({
        orderNo: z.string().meta({ example: 'AR-10479' }),
        reason: z.enum(CONSIGNMENT_PROBLEMS).meta({
          description:
            'NOT_CONFIRMED: still pending. ALREADY_SENT: has left before. NOT_POSSIBLE: cancelled or never paid. ' +
            'CODE_USED: another order has this code. JUST_CHANGED: someone else was faster',
        }),
        message: z.string().meta({ example: 'Confirm this order first' }),
        status: z.enum(ORDER_STATUSES).nullable(),
      }),
    ),
    smsFailed: z.array(z.string()).meta({ description: 'Sent, but the SMS was not' }),
  })
  .meta({ id: 'BulkConsignmentsResult' });
export type BulkConsignmentsResult = z.infer<typeof BulkConsignmentsResultSchema>;
