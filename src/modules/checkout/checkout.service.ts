import type { Request } from 'express';

import { config } from '../../config/env.js';
import type { DeliveryZone, PaymentMethod, PrismaClient } from '../../generated/prisma/client.js';
import { AppError, badRequest, conflict, ErrorCode, notFound } from '../../lib/http/errors.js';
import { logger } from '../../lib/logger.js';
import { toTaka } from '../../lib/money.js';
import { keyedHash } from '../../lib/secure-token.js';
import { checkPlace, createAddress } from '../account/addresses.service.js';
import { cartRepository } from '../cart/cart.repository.js';
import { type BuiltLine, computeCart, findCart } from '../cart/cart.service.js';
import { loadLocations, type Locations } from '../locations/locations.service.js';
import { sendSms } from '../messaging/sms.service.js';
import { cardGateway } from '../payments/card-gateway.js';
import type { PaymentDto } from '../payments/payments.schemas.js';
import { MIN_CARD_TOTAL, paymentExpired, startPayment } from '../payments/payments.service.js';
import { publicUrlFor } from '../uploads/storage.service.js';
import {
  checkoutRepository as repo,
  type NewOrder,
  type NewOrderLine,
  OrderConflict,
  type OrderRow,
} from './checkout.repository.js';
import type { CheckoutInput, OrderDto } from './checkout.schemas.js';
import { zoneForThana } from './zones.service.js';

type Db = PrismaClient;

/** Methods this server can take: Card needs the Stripe keys; bKash and Nagad come later. */
const canTake = (method: PaymentMethod) =>
  method === 'COD' || (method === 'CARD' && cardGateway() !== null);

export const zoneDto = (z: {
  id: number;
  nameBn: string;
  nameEn: string;
  coversBn: string;
  coversEn: string;
  charge: number;
  etaBn: string;
  etaEn: string;
}) => ({
  id: z.id,
  nameBn: z.nameBn,
  nameEn: z.nameEn,
  coversBn: z.coversBn,
  coversEn: z.coversEn,
  charge: toTaka(z.charge),
  etaBn: z.etaBn,
  etaEn: z.etaEn,
});

/** GET /checkout/options: zone cards, payment methods, thresholds (PDF 05). */
export async function checkoutOptions(db: Db) {
  const [zones, methods, settings] = await Promise.all([
    db.deliveryZone.findMany({
      where: { isActive: true },
      orderBy: [{ sortOrder: 'asc' }, { id: 'asc' }],
    }),
    db.paymentMethodSetting.findMany({ orderBy: { sortOrder: 'asc' } }),
    db.storeSetting.findUnique({ where: { id: 1 } }),
  ]);
  return {
    zones: zones.map(zoneDto),
    paymentMethods: methods.map((m) => ({
      method: m.method,
      nameBn: m.nameBn,
      nameEn: m.nameEn,
      descriptionBn: m.descriptionBn,
      descriptionEn: m.descriptionEn,
      available: m.isEnabled && canTake(m.method),
    })),
    freeDeliveryOver: settings?.freeDeliveryOver == null ? null : toTaka(settings.freeDeliveryOver),
    minimumOrder: toTaka(settings?.minimumOrder ?? 0),
    stripePublishableKey: methods.some((m) => m.method === 'CARD' && m.isEnabled)
      ? (cardGateway()?.publishableKey ?? null)
      : null,
  };
}

/** GET /checkout/quote?thanaId=: the zone for that thana and the cart with its delivery charge. */
export async function checkoutQuote(db: Db, req: Request, thanaId: number) {
  const zone = await zoneForThana(db, await loadLocations(db), thanaId);
  const computed = await computeCart(db, await findCart(db, req), { zoneCharge: zone.charge });
  return { zone: zoneDto(zone), cart: computed.dto };
}

const tokenFor = (checkoutId: string) =>
  keyedHash(config.jwt.refreshSecret, `confirm:${checkoutId}`);
export const confirmationHashFor = (checkoutId: string) =>
  hashConfirmationToken(tokenFor(checkoutId));
export const hashConfirmationToken = (token: string) =>
  keyedHash(config.jwt.refreshSecret, `confirm-token:${token}`);

export function toOrderDto(loc: Locations, o: OrderRow): OrderDto {
  const place = (p: { id: number; nameBn: string; nameEn: string } | undefined) => ({
    id: p?.id ?? 0,
    nameBn: p?.nameBn ?? '',
    nameEn: p?.nameEn ?? '',
  });
  const thana = loc.thana.get(o.thanaId);
  return {
    orderNo: o.orderNo ?? '',
    status: o.status,
    paymentStatus: o.paymentStatus,
    paymentMethod: o.paymentMethod,
    createdAt: o.createdAt.toISOString(),
    name: o.name,
    phone: o.phone,
    email: o.email,
    address: {
      addressLine: o.addressLine,
      thana: { ...place(thana), isCityArea: thana?.isCityArea ?? false },
      district: place(loc.district.get(o.districtId)),
      division: place(loc.division.get(o.divisionId)),
    },
    zone: { nameBn: o.zoneNameBn, nameEn: o.zoneNameEn, etaBn: o.zoneEtaBn, etaEn: o.zoneEtaEn },
    items: o.items.map((i) => ({
      productId: i.productId,
      variantId: i.variantId,
      nameBn: i.productNameBn,
      nameEn: i.productNameEn,
      variantLabelBn: i.variantLabelBn,
      variantLabelEn: i.variantLabelEn,
      sku: i.sku,
      imageUrl: i.imagePath ? publicUrlFor(i.imagePath) : null,
      unitPrice: toTaka(i.unitPrice),
      compareAtPrice: i.compareAtPrice === null ? null : toTaka(i.compareAtPrice),
      quantity: i.quantity,
      lineTotal: toTaka(i.lineTotal),
      isPreorder: i.isPreorder,
    })),
    subtotal: toTaka(o.subtotal),
    discount: toTaka(o.discount),
    deliveryCharge: toTaka(o.deliveryCharge),
    total: toTaka(o.total),
    couponCode: o.couponCode,
    note: o.note,
  };
}

const fail = (status: number, code: ErrorCode, message: string, details?: unknown) =>
  new AppError(status, code, message, details);

/** The zone as it is copied onto the order. */
export const zoneSnapshot = (z: DeliveryZone): NewOrder['zone'] => ({
  id: z.id,
  nameBn: z.nameBn,
  nameEn: z.nameEn,
  etaBn: z.etaBn,
  etaEn: z.etaEn,
  etaDays: z.etaDays,
});

/** Names, prices and images as they are now, copied onto the order. */
export const orderLines = (lines: readonly BuiltLine[]): NewOrderLine[] =>
  lines.map((l) => ({
    productId: l.row.variant.product.id,
    variantId: l.row.variant.id,
    flashSaleItemId: l.flashSaleItemId,
    productNameBn: l.row.variant.product.nameBn,
    productNameEn: l.row.variant.product.nameEn,
    variantLabelBn: l.row.variant.labelBn,
    variantLabelEn: l.row.variant.labelEn,
    sku: l.row.variant.sku,
    imagePath: l.row.variant.product.images[0]?.path ?? null,
    unitPrice: l.unitPrice,
    compareAtPrice: l.compareAtPrice,
    quantity: l.quantity,
    isPreorder: l.dto.isPreorder,
  }));

export interface PlacedOrder {
  order: OrderDto;
  confirmationToken: string;
  payment: PaymentDto | null;
  created: boolean;
}

/**
 * The order and, for a card order that still needs paying, its payment. The order is already
 * placed here, so a problem at Stripe is not an error: payment is null and the page offers "Try again".
 */
async function placed(
  db: Db,
  loc: Locations,
  row: OrderRow,
  checkoutId: string,
  created: boolean,
): Promise<PlacedOrder> {
  let order = row;
  let payment: PaymentDto | null = null;
  if (row.status === 'AWAITING_PAYMENT') {
    try {
      payment = await startPayment(db, row);
    } catch (e) {
      if (!(e instanceof AppError)) throw e;
    }
    if (!payment) order = (await repo.findByCheckoutId(db, checkoutId)) ?? row;
  }
  return {
    order: toOrderDto(loc, order),
    confirmationToken: tokenFor(checkoutId),
    payment,
    created,
  };
}

/**
 * POST /orders/:orderNo/payment: pay (again) for a card order. Also tells the page whether the
 * payment went through, without waiting for the webhook.
 */
export async function payOrder(db: Db, orderNo: string, confirmationToken: string) {
  const loc = await loadLocations(db);
  const row = await repo.findByOrderNo(db, orderNo);
  if (row?.confirmationTokenHash !== hashConfirmationToken(confirmationToken)) {
    throw notFound('Order not found');
  }
  if (row.paymentMethod !== 'CARD') throw badRequest('This order is not paid by card');
  if (row.status === 'CANCELLED') throw paymentExpired();
  if (row.status !== 'AWAITING_PAYMENT') return { order: toOrderDto(loc, row), payment: null };
  const payment = await startPayment(db, row);
  const order = payment ? row : ((await repo.findByOrderNo(db, orderNo)) ?? row);
  return { order: toOrderDto(loc, order), payment };
}

/** An order that already exists for this checkoutId — only for the same visitor. */
function repeat(
  db: Db,
  loc: Locations,
  req: Request,
  o: OrderRow,
  checkoutId: string,
): Promise<PlacedOrder> {
  if (o.customerId !== (req.customerId ?? null)) throw conflict('This checkout was already used');
  return placed(db, loc, o, checkoutId, false);
}

/**
 * POST /checkout (P3-BE-05 / 06). Re-prices the cart for the address, checks everything, then
 * writes the order in one transaction (checkout.repository).
 */
export async function placeOrder(db: Db, req: Request, input: CheckoutInput): Promise<PlacedOrder> {
  const loc = await loadLocations(db);
  const existing = await repo.findByCheckoutId(db, input.checkoutId);
  if (existing) return repeat(db, loc, req, existing, input.checkoutId);
  if (req.customerId !== undefined) {
    // Blocked by staff (admin customer page): the 15-minute login token may still be valid.
    const customer = await db.customer.findUnique({
      where: { id: req.customerId },
      select: { status: true },
    });
    if (customer?.status !== 'ACTIVE') {
      throw new AppError(
        403,
        ErrorCode.ACCOUNT_BLOCKED,
        'This account is blocked. Please contact us.',
      );
    }
  }

  // Where to: a saved address (signed-in customers) or a new one.
  let place: { divisionId: number; districtId: number; thanaId: number; addressLine: string };
  if ('addressId' in input.address) {
    const saved =
      req.customerId === undefined
        ? null
        : await db.address.findFirst({
            where: { id: input.address.addressId, customerId: req.customerId },
          });
    if (!saved) throw notFound('Address not found');
    place = saved;
  } else {
    checkPlace(loc, input.address);
    place = input.address;
  }

  // How to pay.
  const method = await db.paymentMethodSetting.findUnique({
    where: { method: input.paymentMethod },
  });
  if (!method?.isEnabled || !canTake(input.paymentMethod)) {
    throw fail(
      400,
      ErrorCode.PAYMENT_METHOD_UNAVAILABLE,
      'This payment method is not available yet. Please choose another',
    );
  }

  // What: the cart, priced for this address and phone.
  const zone = await zoneForThana(db, loc, place.thanaId);
  const cart = await findCart(db, req);
  const c = await computeCart(db, cart, { zoneCharge: zone.charge, phone: input.phone });
  if (!cart || c.lines.length === 0) throw fail(400, ErrorCode.CART_EMPTY, 'Your cart is empty');
  if (c.couponRemoved) {
    throw fail(409, ErrorCode.COUPON_INVALID, c.couponRemoved.reason, { cart: c.dto });
  }
  if (c.blocked || c.lines.some((l) => l.dto.issue !== null)) {
    throw fail(
      409,
      ErrorCode.CART_CHANGED,
      'Some items in your cart changed. Please check your cart',
      { cart: c.dto },
    );
  }
  if (!c.summary.minimumOrder.met) {
    throw fail(
      400,
      ErrorCode.MINIMUM_ORDER_NOT_MET,
      `The minimum order is ৳${String(toTaka(c.summary.minimumOrder.amount))}`,
      {
        cart: c.dto,
      },
    );
  }
  if (Math.round(input.expectedTotal * 100) !== c.summary.total) {
    throw fail(
      409,
      ErrorCode.PRICE_CHANGED,
      `The total is now ৳${String(toTaka(c.summary.total))}. Please check and confirm again`,
      {
        cart: c.dto,
      },
    );
  }

  const byCard = input.paymentMethod === 'CARD';
  if (byCard && c.summary.total < MIN_CARD_TOTAL) {
    throw fail(
      400,
      ErrorCode.PAYMENT_METHOD_UNAVAILABLE,
      `Card payment starts at ৳${String(toTaka(MIN_CARD_TOTAL))}. Please choose cash on delivery`,
    );
  }
  const unpaidMinutes = byCard
    ? ((await db.storeSetting.findUnique({ where: { id: 1 } }))?.unpaidOrderMinutes ?? 30)
    : 0;

  const order: NewOrder = {
    checkoutId: input.checkoutId,
    confirmationTokenHash: confirmationHashFor(input.checkoutId),
    customerId: req.customerId ?? null,
    name: input.name,
    phone: input.phone,
    email: input.email ?? null,
    divisionId: place.divisionId,
    districtId: place.districtId,
    thanaId: place.thanaId,
    addressLine: place.addressLine,
    zone: zoneSnapshot(zone),
    subtotal: c.summary.subtotal,
    discount: c.summary.discount,
    deliveryCharge: c.summary.deliveryCharge ?? zone.charge,
    total: c.summary.total,
    coupon: c.coupon && { id: c.coupon.id, code: c.coupon.code },
    paymentMethod: input.paymentMethod,
    // COD (P3-BE-06): straight to the admin's Pending list. Card (P3-BE-07): only once it is paid.
    status: byCard ? 'AWAITING_PAYMENT' : 'PENDING',
    paymentDueAt: byCard ? new Date(Date.now() + unpaidMinutes * 60_000) : null,
    note: input.note === undefined || input.note === '' ? null : input.note,
    ip: req.ip ?? null,
    cartId: cart.id,
    adminUserId: null,
    lines: orderLines(c.lines),
  };

  let row: OrderRow | null;
  try {
    row = await repo.placeOrder(db, order);
  } catch (e) {
    if (!(e instanceof OrderConflict)) throw e;
    const item = c.lines.find((l) => l.row.variant.id === e.variantId)?.row.variant.product.nameEn;
    if (e.reason === 'STOCK')
      throw fail(
        409,
        ErrorCode.OUT_OF_STOCK,
        `Sorry, ${item ?? 'an item'} just sold out. Please check your cart`,
      );
    if (e.reason === 'FLASH_SALE') {
      throw fail(
        409,
        ErrorCode.PRICE_CHANGED,
        `The flash sale for ${item ?? 'an item'} just sold out. Please check your cart`,
      );
    }
    // The coupon can no longer be used: take it off so the next try shows the real total.
    await cartRepository.setCoupon(db, cart.id, null);
    throw fail(
      409,
      ErrorCode.COUPON_INVALID,
      e.reason === 'COUPON_USED_BY_PHONE'
        ? 'You have already used this coupon code'
        : 'This coupon code has been fully used',
    );
  }
  if (!row) {
    // A double click: the other request placed it.
    const other = await repo.findByCheckoutId(db, input.checkoutId);
    if (!other) throw conflict('Please try again');
    return repeat(db, loc, req, other, input.checkoutId);
  }

  if (
    req.customerId !== undefined &&
    !('addressId' in input.address) &&
    input.address.saveAddress
  ) {
    try {
      await createAddress(db, loc, req.customerId, {
        label: input.address.saveAddress.label,
        recipientName: input.name,
        phone: input.phone,
        divisionId: place.divisionId,
        districtId: place.districtId,
        thanaId: place.thanaId,
        addressLine: place.addressLine,
      });
    } catch (e) {
      logger.warn({ err: e, orderNo: row.orderNo }, 'Order placed, but the address was not saved');
    }
  }
  if (!byCard) {
    // Card orders get their SMS when the payment arrives (payments.service).
    try {
      await sendSms(
        row.phone,
        `AR Mart: your order ${row.orderNo ?? ''} is placed. Total ৳${String(toTaka(row.total))}. We will call you to confirm.`,
      );
    } catch (e) {
      logger.warn({ err: e, orderNo: row.orderNo }, 'Order SMS not sent');
    }
  }
  logger.info(
    { orderNo: row.orderNo, total: row.total, method: row.paymentMethod },
    'Order placed',
  );
  return placed(db, loc, row, input.checkoutId, true);
}
