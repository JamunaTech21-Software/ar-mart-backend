import { z } from 'zod';

import { normalizePhone } from '../../lib/phone.js';
import { SOCIAL_PLATFORMS } from '../content/content.schemas.js';

/** Settings of the owner (PDF 21, plan.md P9-BE-03, 04 and 05). */

export const MAX_ZONES = 20;
export const MAX_AREAS = 500;
export const PAYMENT_METHODS = ['COD', 'BKASH', 'NAGAD', 'CARD'] as const;

const blankToNull = (v: unknown) => (typeof v === 'string' && v.trim() === '' ? null : v);
const name = (max: number) => z.string().trim().min(1, 'Fill this in').max(max);
const optionalText = (max: number) =>
  z.preprocess(blankToNull, z.string().trim().max(max).nullable());
const Taka = (max: number) =>
  z
    .number()
    .min(0)
    .max(max)
    .refine((v) => Math.abs(v * 100 - Math.round(v * 100)) < 1e-6, 'At most 2 decimals (poisha)');
const Ids = z
  .array(z.number().int().positive())
  .max(MAX_AREAS)
  .refine((ids) => new Set(ids).size === ids.length, 'A place is in the list twice');

// ── Delivery zones ───────────────────────────────────────────────────────────

const ZoneFields = z.object({
  nameBn: name(80),
  nameEn: name(80),
  coversBn: name(160).meta({ description: '"Covers" column, e.g. "ঢাকা সিটি কর্পোরেশন"' }),
  coversEn: name(160).meta({ example: 'Dhaka city corporations' }),
  charge: Taka(5_000).meta({ description: 'Taka', example: 60 }),
  etaBn: name(60),
  etaEn: name(60).meta({ example: '24 hours' }),
  etaDays: z
    .number()
    .int()
    .min(1)
    .max(30)
    .meta({ description: 'Upper end in days, for the expected delivery date' }),
  isActive: z.boolean(),
  districtIds: Ids.meta({ description: 'Whole districts in this zone' }),
  thanaIds: Ids.meta({ description: 'Single thanas in this zone; a thana wins over its district' }),
});
export type ZoneInput = z.output<typeof ZoneFields>;
export const CreateZoneBody = ZoneFields.extend({
  isActive: ZoneFields.shape.isActive.default(true),
  districtIds: ZoneFields.shape.districtIds.default([]),
  thanaIds: ZoneFields.shape.thanaIds.default([]),
});
export const UpdateZoneBody = ZoneFields.partial().refine((b) => Object.keys(b).length > 0, {
  error: 'Send at least one field',
});
export const ZoneIdParams = z.object({ id: z.coerce.number().int().positive() });

const Place = z.object({ id: z.number().int(), nameBn: z.string(), nameEn: z.string() });
export const AdminZoneSchema = z
  .object({
    id: z.number().int(),
    nameBn: z.string(),
    nameEn: z.string(),
    coversBn: z.string(),
    coversEn: z.string(),
    charge: z.number(),
    etaBn: z.string(),
    etaEn: z.string(),
    etaDays: z.number().int(),
    isActive: z.boolean(),
    isDefault: z
      .boolean()
      .meta({ description: 'Places not in any zone fall here; it cannot be switched off' }),
    districts: z.array(Place),
    thanas: z.array(Place.extend({ districtId: z.number().int() })),
  })
  .meta({ id: 'AdminDeliveryZone' });
export const ZoneSavedSchema = AdminZoneSchema.extend({
  moved: z
    .array(
      z.object({
        kind: z.enum(['district', 'thana']),
        id: z.number().int(),
        fromZoneId: z.number().int(),
      }),
    )
    .meta({ description: 'Places taken over from other zones by this save' }),
}).meta({ id: 'AdminDeliveryZoneSaved' });

// ── Free delivery, minimum order, payment methods ────────────────────────────

const MethodFields = z.object({
  method: z.enum(PAYMENT_METHODS),
  isEnabled: z.boolean(),
  nameBn: name(60),
  nameEn: name(60),
  descriptionBn: name(160),
  descriptionEn: name(160),
});
export const DeliveryPaymentsBody = z.object({
  freeDeliveryOver: Taka(1_000_000)
    .nullable()
    .meta({ description: 'Taka; null = never free', example: 1000 }),
  minimumOrder: Taka(100_000).meta({ example: 200 }),
  unpaidOrderMinutes: z
    .number()
    .int()
    .min(10)
    .max(1440)
    .meta({ description: 'Card orders not paid in this time are cancelled' }),
  methods: z
    .array(MethodFields)
    .length(PAYMENT_METHODS.length, 'Send all 4 payment methods')
    .refine(
      (m) => new Set(m.map((x) => x.method)).size === m.length,
      'A method is in the list twice',
    )
    .meta({ description: 'All 4, in the order to show' }),
});
export const DeliveryPaymentsSchema = z
  .object({
    freeDeliveryOver: z.number().nullable(),
    minimumOrder: z.number(),
    unpaidOrderMinutes: z.number().int(),
    methods: z.array(
      MethodFields.extend({
        ready: z.boolean().meta({ description: 'The server is set up for it' }),
        notReadyReason: z.string().nullable(),
      }),
    ),
  })
  .meta({ id: 'AdminDeliveryPayments' });

// ── Store details ────────────────────────────────────────────────────────────

const Hotline = z.preprocess(
  blankToNull,
  z
    .string()
    .trim()
    .max(30)
    .regex(/^\+?[\d\s-]{3,20}$/, 'Use digits, spaces and dashes, e.g. 09600-000000 or 16xxx')
    .refine((v) => v.replace(/\D/g, '').length >= 5, 'Too short')
    .nullable(),
);
const Mobile = z.preprocess(
  blankToNull,
  z
    .string()
    .max(20)
    .transform((v, ctx) => {
      const p = normalizePhone(v);
      if (p === null) {
        ctx.addIssue({
          code: 'custom',
          message: 'Enter a Bangladeshi mobile number, e.g. 01712345678',
        });
        return z.NEVER;
      }
      return p;
    })
    .nullable(),
);
export const StoreDetailsBody = z.object({
  taglineBn: optionalText(300),
  taglineEn: optionalText(300),
  hotline: Hotline.meta({ example: '09600-000000' }),
  whatsapp: Mobile.meta({ example: '01700000000' }),
  email: z.preprocess(blankToNull, z.email().max(120).nullable()),
  addressBn: optionalText(300),
  addressEn: optionalText(300),
  socialLinks: z
    .array(
      z.object({
        platform: z.enum(SOCIAL_PLATFORMS),
        url: z.url({ protocol: /^https$/, error: 'Use an https link' }).max(500),
      }),
    )
    .max(10)
    .refine((l) => new Set(l.map((x) => x.platform)).size === l.length, 'One link per platform'),
});
export const StoreDetailsSchema = z
  .object({
    taglineBn: z.string().nullable(),
    taglineEn: z.string().nullable(),
    hotline: z.string().nullable(),
    whatsapp: z.string().nullable(),
    email: z.string().nullable(),
    addressBn: z.string().nullable(),
    addressEn: z.string().nullable(),
    socialLinks: z.array(z.object({ platform: z.enum(SOCIAL_PLATFORMS), url: z.string() })),
  })
  .meta({ id: 'AdminStoreDetails' });
