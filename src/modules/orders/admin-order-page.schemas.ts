import { z } from 'zod';

import { ORDER_STATUSES, OrderSchema } from '../checkout/checkout.schemas.js';
import { COURIER_CODES } from './couriers.js';
import { STEP_STATES, TIMELINE_STEPS } from './order-progress.js';
import { OrderProgressSchema } from './orders.schemas.js';

export const CALL_RESULTS = ['NO_ANSWER', 'CALL_LATER', 'CONFIRMED'] as const;
/** "Call attempt 1 of 3" (PDF 14). Staff may call more often. */
export const PLANNED_CALLS = 3;

const Note = z.string().trim().min(1).max(500);

export const AddNoteBody = z.object({
  text: Note.meta({ example: 'Wants delivery after 5 pm' }),
});

export const LogCallBody = z
  .object({
    attempt: z.number().int().min(1).max(100).meta({
      description:
        '`calls.attempts` + 1. If someone logged a call meanwhile (or on a double click) → 409',
    }),
    result: z.enum(CALL_RESULTS),
    note: Note.optional(),
    confirmOrder: z.boolean().default(false).meta({
      description: 'With CONFIRMED: also move the order to Confirmed, in the same step',
    }),
    sendSms: z.boolean().default(false).meta({ description: 'With confirmOrder: send the SMS' }),
  })
  .refine((b) => !b.confirmOrder || b.result === 'CONFIRMED', {
    path: ['confirmOrder'],
    error: 'Only when the customer confirmed',
  })
  .refine((b) => !b.sendSms || b.confirmOrder, {
    path: ['sendSms'],
    error: 'Only together with confirmOrder',
  });

export const RefundBody = z
  .object({
    amount: z.number().positive().meta({
      description: 'Taka: the amount shown in the dialog. Must be `payment.refund.amount`',
      example: 798,
    }),
    byHand: z.boolean().default(false).meta({
      description:
        'true: the money was given back outside the card system (cash, bKash …); only recorded',
    }),
    note: Note.optional().meta({
      description: 'Needed with byHand: how it was given back. Staff only',
      example: 'bKash to 01712345678, TrxID 9A7B6C',
    }),
  })
  .refine((b) => !b.byHand || b.note !== undefined, {
    path: ['note'],
    error: 'Say how the money was given back',
  });

const Staff = z.object({ id: z.number().int(), name: z.string().meta({ example: 'Sumaiya' }) });

export const AdminOrderPageSchema = z
  .object({
    order: OrderSchema,
    receivedAt: z.iso.datetime().meta({ description: '"Placed 10 Dec 2026, 3:12 PM"' }),
    unitCount: z.number().int().meta({ description: '"Items (4)": all units', example: 4 }),
    nextStatuses: z
      .array(z.enum(ORDER_STATUSES))
      .meta({ description: 'For the status list and the Confirm / Cancel buttons' }),
    expectedDeliveryOn: OrderProgressSchema.shape.expectedDeliveryOn,
    courier: OrderProgressSchema.shape.courier.meta({
      description: 'What the customer sees. For the courier card use `consignment`',
    }),
    consignment: z
      .object({
        canCreate: z
          .boolean()
          .meta({ description: 'Confirmed or packed: show "Create consignment"' }),
        canEdit: z
          .boolean()
          .meta({ description: 'Shipped: courier, code and COD can be corrected' }),
        codDue: z.number().meta({
          description: 'Taka: fill it in as COD amount, also the highest one',
          example: 798,
        }),
        saved: z
          .object({
            courier: z.enum(COURIER_CODES).nullable().meta({
              description: 'null: an order from before the courier list; `name` is still set',
            }),
            name: z.string().nullable().meta({ example: 'Pathao' }),
            trackingCode: z.string().nullable().meta({ example: 'CN-88213' }),
            codAmount: z.number().nullable().meta({ description: 'Taka', example: 798 }),
          })
          .nullable()
          .meta({ description: 'null: no parcel yet, or shipped without choosing a courier' }),
      })
      .meta({ description: 'The courier card' }),
    payment: z.object({
      paid: z.number().meta({ description: 'Taka received and not given back', example: 0 }),
      refund: z
        .object({
          amount: z.number().meta({ description: 'Taka, always the whole order', example: 798 }),
          via: z.enum(['CARD', 'HAND']).meta({
            description:
              'CARD: Stripe pays it back to the card. HAND: staff give it back; send `byHand: true` and a note',
          }),
        })
        .nullable()
        .meta({ description: 'null: nothing to refund, hide the button' }),
    }),
    customer: z
      .object({
        id: z.number().int().nullable().meta({ description: 'null: ordered as a guest' }),
        orderCount: z.number().int().meta({ example: 4 }),
        spent: z.number().meta({ description: 'Taka: delivered orders only', example: 3120 }),
      })
      .meta({ description: 'All orders of this account or phone number' }),
    timeline: z.array(
      z.object({
        step: z.enum(TIMELINE_STEPS),
        state: z.enum(STEP_STATES),
        at: z.iso.datetime().nullable(),
        by: z
          .object({
            type: z.enum(['CUSTOMER', 'STAFF', 'SYSTEM']),
            name: z
              .string()
              .nullable()
              .meta({ description: 'Only for STAFF. On PLACED: who entered the phone order' }),
          })
          .nullable(),
        note: z.string().nullable().meta({ description: 'e.g. why it was cancelled' }),
      }),
    ),
    calls: z
      .object({
        attempts: z.number().int().meta({ example: 1 }),
        planned: z.number().int().meta({ example: PLANNED_CALLS }),
        assignedTo: Staff.nullable().meta({ description: 'Who called last; null: nobody yet' }),
        lastResult: z.enum(CALL_RESULTS).nullable(),
      })
      .meta({ description: '"Assigned to Sumaiya · call attempt 1 of 3"' }),
    log: z
      .array(
        z.object({
          id: z.number().int(),
          kind: z.enum(['NOTE', 'CALL', 'REFUND', 'REFUND_FAILED', 'RESTOCK', 'COURIER']),
          at: z.iso.datetime(),
          by: Staff.nullable().meta({ description: 'null: the system' }),
          text: z.string().nullable(),
          callResult: z.enum(CALL_RESULTS).nullable(),
        }),
      )
      .meta({ description: 'Internal entries, oldest first. Customers never see them' }),
  })
  .meta({ id: 'AdminOrderPage', description: 'Everything on PDF 14' });

export const CallLoggedSchema = z
  .object({
    order: AdminOrderPageSchema,
    sms: z.enum(['SENT', 'FAILED', 'NONE']),
  })
  .meta({ id: 'CallLogged' });
