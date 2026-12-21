import type { z } from 'zod';

import type { DeliveryZone, PrismaClient } from '../../generated/prisma/client.js';
import { AppError, conflict, ErrorCode, notFound, validationError } from '../../lib/http/errors.js';
import { logger } from '../../lib/logger.js';
import { toPoisha, toTaka } from '../../lib/money.js';
import { checkPlace } from '../account/addresses.service.js';
import { cartRepository } from '../cart/cart.repository.js';
import { type ComputedItems, computeItems } from '../cart/cart.service.js';
import { COUPON_USED_BY_PHONE } from '../cart/coupons.js';
import { checkoutRepository, OrderConflict } from '../checkout/checkout.repository.js';
import {
  confirmationHashFor,
  orderLines,
  zoneDto,
  zoneSnapshot,
} from '../checkout/checkout.service.js';
import { zoneForThana } from '../checkout/zones.service.js';
import { loadLocations } from '../locations/locations.service.js';
import { orderPage } from './admin-order-page.service.js';
import { findAdminRow, hotlineOf } from './admin-orders.service.js';
import type {
  CustomerLookupSchema,
  ManualOrderBody,
  ManualQuoteBody,
} from './manual-orders.schemas.js';
import { type SmsOutcome, tellCustomer } from './order-sms.js';

/** Orders staff enter for customers on the phone (PDF 13 "Manual order", plan.md P7-BE-07). */
type Db = PrismaClient;
type Input = z.output<typeof ManualOrderBody>;

/** GET /admin/customers/lookup: fills in name and address for a phone number. */
export async function lookupCustomer(
  db: Db,
  phone: string,
): Promise<z.infer<typeof CustomerLookupSchema>> {
  const place = { divisionId: true, districtId: true, thanaId: true, addressLine: true } as const;
  const received = { phone, receivedAt: { not: null } };
  const [loc, account, last, orderCount] = await Promise.all([
    loadLocations(db),
    db.customer.findUnique({
      where: { phone },
      select: {
        id: true,
        name: true,
        addresses: { orderBy: [{ isDefault: 'desc' }, { id: 'desc' }], take: 1, select: place },
      },
    }),
    db.order.findFirst({
      where: received,
      orderBy: { id: 'desc' },
      select: { name: true, ...place },
    }),
    db.order.count({ where: received }),
  ]);
  const address = last ?? account?.addresses[0];
  const division = address && loc.division.get(address.divisionId);
  const district = address && loc.district.get(address.districtId);
  const thana = address && loc.thana.get(address.thanaId);
  const names = (p: { id: number; nameBn: string; nameEn: string }) => ({
    id: p.id,
    nameBn: p.nameBn,
    nameEn: p.nameEn,
  });
  return {
    phone,
    customerId: account?.id ?? null,
    name: last?.name ?? account?.name ?? null,
    address:
      address && division && district && thana
        ? {
            addressLine: address.addressLine,
            thana: { ...names(thana), isCityArea: thana.isCityArea },
            district: names(district),
            division: names(division),
          }
        : null,
    orderCount,
  };
}

/** The chosen sizes at today's prices, with the shop's own rules. */
async function price(
  db: Db,
  input: Pick<z.output<typeof ManualQuoteBody>, 'items' | 'couponCode' | 'phone'>,
  zone: DeliveryZone | null,
): Promise<ComputedItems> {
  const now = new Date();
  const ids = input.items.map((i) => i.variantId);
  const variants = new Map((await cartRepository.variants(db, ids, now)).map((v) => [v.id, v]));
  const gone = input.items.flatMap((item, i) =>
    variants.has(item.variantId)
      ? []
      : [
          {
            location: 'body' as const,
            path: `items.${String(i)}.variantId`,
            message: 'This size no longer exists',
          },
        ],
  );
  if (gone.length > 0) throw validationError(gone);
  const rows = input.items.flatMap(({ variantId, quantity }) => {
    const variant = variants.get(variantId);
    return variant ? [{ id: variantId, quantity, variant }] : [];
  });
  const code = input.couponCode;
  const c = await computeItems(db, rows, code === undefined ? null : { code }, {
    zoneCharge: zone?.charge ?? null,
    phone: input.phone ?? null,
    now,
  });
  // The shop's texts speak to the customer; here staff read them.
  if (c.couponRemoved && code !== undefined) {
    const reason =
      c.couponRemoved.reason === COUPON_USED_BY_PHONE
        ? 'This customer has already used this coupon code'
        : c.couponRemoved.reason.replace('in your cart', 'in this order');
    c.couponRemoved = { code, reason };
    c.dto.couponRemoved = c.couponRemoved;
  }
  return c;
}

/** POST /admin/orders/quote */
export async function quoteManualOrder(db: Db, body: z.output<typeof ManualQuoteBody>) {
  const zone =
    body.thanaId === undefined
      ? null
      : await zoneForThana(db, await loadLocations(db), body.thanaId);
  const c = await price(db, body, zone);
  return { zone: zone && zoneDto(zone), cart: c.dto };
}

/** Something is not as staff saw it: the new prices go along, so the page can show them. */
const changed = (code: ErrorCode, message: string, c: ComputedItems) =>
  new AppError(409, code, message, { cart: c.dto });

function checkQuote(c: ComputedItems, expectedTotal: number): void {
  if (c.couponRemoved) throw changed(ErrorCode.COUPON_INVALID, c.couponRemoved.reason, c);
  if (c.lines.some((l) => l.dto.issue !== null)) {
    throw changed(ErrorCode.CART_CHANGED, 'Not everything is in stock any more. Please check', c);
  }
  const { minimumOrder, total } = c.summary;
  if (!minimumOrder.met) {
    throw new AppError(
      400,
      ErrorCode.MINIMUM_ORDER_NOT_MET,
      `The minimum order is ৳${String(toTaka(minimumOrder.amount))}`,
      { cart: c.dto },
    );
  }
  if (toPoisha(expectedTotal) !== total) {
    throw changed(
      ErrorCode.PRICE_CHANGED,
      `The total is now ৳${String(toTaka(total))}. Please tell the customer and save again`,
      c,
    );
  }
}

/** Someone took the last one between the check and the saving. */
function lostRace(e: OrderConflict, c: ComputedItems): AppError {
  const line = c.lines.find((l) => l.row.variant.id === e.variantId);
  const item = line?.row.variant.product.nameEn ?? 'An item';
  const fail = (code: ErrorCode, message: string) => new AppError(409, code, message);
  switch (e.reason) {
    case 'STOCK':
      return fail(ErrorCode.OUT_OF_STOCK, `${item} just sold out. Please check the order`);
    case 'FLASH_SALE':
      return fail(ErrorCode.PRICE_CHANGED, `The flash sale for ${item} just sold out`);
    case 'COUPON_USED_BY_PHONE':
      return fail(ErrorCode.COUPON_INVALID, 'This customer has already used this coupon code');
    default:
      return fail(ErrorCode.COUPON_INVALID, 'This coupon code has been fully used');
  }
}

/** The order this form already made, if any. */
async function madeBefore(db: Db, staffId: number, checkoutId: string): Promise<string | null> {
  const row = await db.order.findUnique({
    where: { checkoutId },
    select: {
      orderNo: true,
      history: { orderBy: { id: 'asc' }, take: 1, select: { adminUserId: true } },
    },
  });
  if (!row) return null;
  if (row.history[0]?.adminUserId !== staffId) throw conflict('This form was already used');
  return row.orderNo;
}

/** Writes the order; answers its number. */
async function save(db: Db, staffId: number, input: Input): Promise<string | null> {
  const loc = await loadLocations(db);
  checkPlace(loc, input.address);
  const zone = await zoneForThana(db, loc, input.address.thanaId);
  const c = await price(db, input, zone);
  checkQuote(c, input.expectedTotal);
  // Only proven numbers are on accounts, so the order shows up under "My orders" of its owner.
  const account = await db.customer.findUnique({
    where: { phone: input.phone },
    select: { id: true },
  });
  try {
    const row = await checkoutRepository.placeOrder(db, {
      checkoutId: input.checkoutId,
      confirmationTokenHash: confirmationHashFor(input.checkoutId),
      customerId: account?.id ?? null,
      name: input.name,
      phone: input.phone,
      email: null,
      ...input.address,
      zone: zoneSnapshot(zone),
      subtotal: c.summary.subtotal,
      discount: c.summary.discount,
      deliveryCharge: c.summary.deliveryCharge ?? zone.charge,
      total: c.summary.total,
      coupon: c.coupon && { id: c.coupon.id, code: c.coupon.code },
      paymentMethod: 'COD',
      status: input.confirm ? 'CONFIRMED' : 'PENDING',
      paymentDueAt: null,
      note: input.note === undefined || input.note === '' ? null : input.note,
      ip: null,
      cartId: null,
      adminUserId: staffId,
      lines: orderLines(c.lines),
    });
    return row?.orderNo ?? null;
  } catch (e) {
    throw e instanceof OrderConflict ? lostRace(e, c) : e;
  }
}

/** POST /admin/orders. `created` is false when this form was already saved. */
export async function createManualOrder(
  db: Db,
  staffId: number,
  input: Input,
): Promise<{ created: boolean; order: Awaited<ReturnType<typeof orderPage>>; sms: SmsOutcome }> {
  const again = async (orderNo: string) => ({
    created: false,
    order: await orderPage(db, orderNo),
    sms: 'NONE' as const,
  });
  const before = await madeBefore(db, staffId, input.checkoutId);
  if (before !== null) return again(before);

  let orderNo: string | null;
  try {
    orderNo = await save(db, staffId, input);
  } catch (e) {
    // On a double click the first one may have taken the last item or the coupon: not a problem then.
    const twin = e instanceof AppError ? await madeBefore(db, staffId, input.checkoutId) : null;
    if (twin !== null) return again(twin);
    throw e;
  }
  if (orderNo === null) {
    const twin = await madeBefore(db, staffId, input.checkoutId);
    if (twin === null) throw conflict('Please try again');
    return again(twin);
  }
  logger.info({ orderNo, byStaffId: staffId, confirmed: input.confirm }, 'Manual order placed');

  let sms: SmsOutcome = 'NONE';
  if (input.sendSms) {
    const row = await findAdminRow(db, orderNo);
    if (!row) throw notFound('Order not found');
    sms = await tellCustomer(row.status, row, await hotlineOf(db));
  }
  return { created: true, order: await orderPage(db, orderNo), sms };
}
