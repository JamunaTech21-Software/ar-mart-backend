import { z } from 'zod';

import { PhoneSchema } from '../../lib/phone.js';
import { ADDRESS_LABELS } from '../account/account.schemas.js';
import { Email, Name } from '../auth/auth.schemas.js';
import { CartSchema } from '../cart/cart.schemas.js';
import { PlaceSchema, ThanaSchema } from '../locations/locations.schemas.js';
import { PaymentSchema } from '../payments/payments.schemas.js';

export const PAYMENT_METHODS = ['COD', 'CARD', 'BKASH', 'NAGAD'] as const;
export const ORDER_STATUSES = [
  'AWAITING_PAYMENT',
  'PENDING',
  'CONFIRMED',
  'PACKED',
  'SHIPPED',
  'DELIVERED',
  'CANCELLED',
  'RETURNED',
] as const;
export const PAYMENT_STATUSES = ['UNPAID', 'PAID', 'FAILED', 'REFUNDED'] as const;

const id = z.number().int().min(1);

export const QuoteQuerySchema = z.object({
  thanaId: z.coerce
    .number()
    .int()
    .min(1)
    .meta({ description: 'The thana chosen in the delivery form', example: 1003 }),
});

const SavedAddress = z.object({
  addressId: id.meta({ description: "One of the customer's saved addresses", example: 1 }),
});
const NewAddress = z.object({
  divisionId: id.meta({ example: 6 }),
  districtId: id.meta({ example: 47 }),
  thanaId: id.meta({ example: 1003 }),
  addressLine: z
    .string()
    .trim()
    .min(5, 'Enter the house, road and area')
    .max(255)
    .meta({ example: 'House 12, Road 5' }),
  saveAddress: z
    .object({ label: z.enum(ADDRESS_LABELS).default('HOME') })
    .optional()
    .meta({ description: 'Signed-in customers: also save it to the address book' }),
});

export const CheckoutBody = z.object({
  checkoutId: z.uuid().meta({
    description:
      'Made once when the checkout page opens (crypto.randomUUID()); sending it again returns the same order',
    example: '0b0f4c2e-6a5e-4c58-9f0e-2d7f0b8e2a11',
  }),
  name: Name.meta({ example: 'Rahima Akter' }),
  phone: PhoneSchema,
  email: Email.optional(),
  address: z
    .union([SavedAddress, NewAddress])
    .meta({ description: '{ addressId } or a new address' }),
  paymentMethod: z.enum(PAYMENT_METHODS).meta({ example: 'COD' }),
  note: z.string().trim().max(500).optional().meta({ example: 'Please deliver after 5 pm' }),
  acceptTerms: z.literal(true, { error: 'Please accept the terms and return policy' }),
  expectedTotal: z.number().min(0).meta({
    description: 'The total (Taka) the page showed; a different server total → 409 PRICE_CHANGED',
    example: 798,
  }),
});
export type CheckoutInput = z.output<typeof CheckoutBody>;

export const ZoneSchema = z
  .object({
    id: z.number().int(),
    nameBn: z.string().meta({ example: 'ঢাকার ভিতরে' }),
    nameEn: z.string().meta({ example: 'Inside Dhaka' }),
    coversBn: z.string(),
    coversEn: z.string().meta({ example: 'Dhaka city corporations' }),
    charge: z.number().meta({ description: 'Taka', example: 60 }),
    etaBn: z.string().meta({ example: '২৪ ঘণ্টা' }),
    etaEn: z.string().meta({ example: '24 hours' }),
  })
  .meta({ id: 'DeliveryZone' });

export const CheckoutOptionsSchema = z
  .object({
    zones: z
      .array(ZoneSchema)
      .meta({ description: 'The zone cards (PDF 05); the address decides which one applies' }),
    paymentMethods: z.array(
      z.object({
        method: z.enum(PAYMENT_METHODS),
        nameBn: z.string(),
        nameEn: z.string().meta({ example: 'Cash on delivery' }),
        descriptionBn: z.string(),
        descriptionEn: z.string(),
        available: z
          .boolean()
          .meta({ description: 'false → show as "coming soon" and do not allow choosing it' }),
      }),
    ),
    freeDeliveryOver: z.number().nullable().meta({ description: 'Taka', example: 1000 }),
    minimumOrder: z.number().meta({ description: 'Taka', example: 200 }),
    stripePublishableKey: z.string().nullable().meta({
      description: 'For loadStripe(), to show the card form; null when Card is not available',
      example: 'pk_test_51ABCDEF',
    }),
  })
  .meta({ id: 'CheckoutOptions' });

export const QuoteSchema = z.object({ zone: ZoneSchema, cart: CartSchema }).meta({
  id: 'CheckoutQuote',
  description: 'The order box on PDF 05 for the chosen thana (delivery charge filled in)',
});

export const OrderSchema = z
  .object({
    orderNo: z.string().meta({ example: 'AR-10001' }),
    status: z.enum(ORDER_STATUSES),
    paymentStatus: z.enum(PAYMENT_STATUSES),
    paymentMethod: z.enum(PAYMENT_METHODS),
    createdAt: z.iso.datetime(),
    name: z.string(),
    phone: z.string().meta({ example: '01712345678' }),
    email: z.string().nullable(),
    address: z.object({
      addressLine: z.string(),
      thana: ThanaSchema,
      district: PlaceSchema,
      division: PlaceSchema,
    }),
    zone: z.object({
      nameBn: z.string(),
      nameEn: z.string(),
      etaBn: z.string(),
      etaEn: z.string(),
    }),
    items: z.array(
      z.object({
        productId: z.number().int().nullable(),
        variantId: z.number().int().nullable(),
        nameBn: z.string(),
        nameEn: z.string(),
        variantLabelBn: z.string(),
        variantLabelEn: z.string(),
        sku: z.string(),
        imageUrl: z.url().nullable(),
        unitPrice: z.number().meta({ description: 'Taka' }),
        compareAtPrice: z.number().nullable(),
        quantity: z.number().int(),
        lineTotal: z.number(),
        isPreorder: z.boolean(),
      }),
    ),
    subtotal: z.number().meta({ example: 820 }),
    discount: z.number().meta({ example: 82 }),
    deliveryCharge: z.number().meta({ example: 60 }),
    total: z.number().meta({ example: 798 }),
    couponCode: z.string().nullable(),
    note: z.string().nullable(),
  })
  .meta({ id: 'Order', description: 'An order as placed (prices in Taka)' });
export type OrderDto = z.infer<typeof OrderSchema>;

export const PlacedOrderSchema = z
  .object({
    order: OrderSchema,
    confirmationToken: z.string().meta({
      description:
        'Lets this browser open the confirmation page (Phase 4) and pay again: keep it with the order number',
    }),
    payment: PaymentSchema.nullable().meta({
      description:
        'Card orders that still need paying. null for COD, when already paid, or when the card payment could not be started (order.status AWAITING_PAYMENT: offer "Try again")',
    }),
  })
  .meta({ id: 'PlacedOrder' });

export const PayOrderSchema = PlacedOrderSchema.omit({ confirmationToken: true }).meta({
  id: 'OrderPayment',
  description: 'payment: null → nothing left to pay (order.paymentStatus is PAID)',
});
