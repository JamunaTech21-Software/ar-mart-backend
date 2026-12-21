import {
  type CheckoutRepository,
  type NewOrder,
  OrderConflict,
  type OrderRow,
} from '../modules/checkout/checkout.repository.js';
import type { OrdersRepository } from '../modules/orders/orders.repository.js';
import { cartState } from './fake-cart-repo.js';

/**
 * In-memory stand-in for checkout.repository: records each NewOrder and returns it as an OrderRow.
 *   vi.mock('./checkout.repository.js', async (orig) => ({ ...(await orig()), checkoutRepository: (await import('../../test/fake-checkout-repo.js')).fakeCheckoutRepo }));
 */
export const checkoutState = {
  orders: [] as { input: NewOrder; row: OrderRow }[],
  /** Make the next placeOrder throw this conflict (once). */
  failNext: null as OrderConflict['reason'] | null,
  failVariant: undefined as number | undefined,
};
let nextId = 1;

export function resetFakeCheckout(): void {
  checkoutState.orders = [];
  checkoutState.failNext = null;
  checkoutState.failVariant = undefined;
}

function toRow(id: number, o: NewOrder): OrderRow {
  return {
    id,
    orderNo: `AR-${String(10000 + id)}`,
    checkoutId: o.checkoutId,
    paymentDueAt: o.paymentDueAt,
    customerId: o.customerId,
    status: o.status,
    paymentStatus: 'UNPAID',
    paymentMethod: o.paymentMethod,
    createdAt: new Date(),
    name: o.name,
    phone: o.phone,
    email: o.email,
    addressLine: o.addressLine,
    divisionId: o.divisionId,
    districtId: o.districtId,
    thanaId: o.thanaId,
    zoneNameBn: o.zone.nameBn,
    zoneNameEn: o.zone.nameEn,
    zoneEtaBn: o.zone.etaBn,
    zoneEtaEn: o.zone.etaEn,
    etaDays: o.zone.etaDays,
    courierName: null,
    trackingCode: null,
    subtotal: o.subtotal,
    discount: o.discount,
    deliveryCharge: o.deliveryCharge,
    total: o.total,
    couponCode: o.coupon?.code ?? null,
    note: o.note,
    confirmationTokenHash: o.confirmationTokenHash,
    history: [{ status: o.status, createdAt: new Date() }],
    items: o.lines.map((l) => ({
      productId: l.productId,
      variantId: l.variantId,
      productNameBn: l.productNameBn,
      productNameEn: l.productNameEn,
      variantLabelBn: l.variantLabelBn,
      variantLabelEn: l.variantLabelEn,
      sku: l.sku,
      imagePath: l.imagePath,
      unitPrice: l.unitPrice,
      compareAtPrice: l.compareAtPrice,
      quantity: l.quantity,
      lineTotal: l.unitPrice * l.quantity,
      isPreorder: l.isPreorder,
    })),
  };
}

export const fakeCheckoutRepo: CheckoutRepository = {
  findByCheckoutId: (_db, checkoutId) =>
    Promise.resolve(
      checkoutState.orders.find((o) => o.input.checkoutId === checkoutId)?.row ?? null,
    ),
  findByOrderNo: (_db, orderNo) =>
    Promise.resolve(checkoutState.orders.find((o) => o.row.orderNo === orderNo)?.row ?? null),
  findByOrderNos: (_db, orderNos) =>
    Promise.resolve(
      checkoutState.orders.map((o) => o.row).filter((r) => orderNos.includes(r.orderNo ?? '')),
    ),
  placeOrder: (_db, o) => {
    if (checkoutState.failNext) {
      const reason = checkoutState.failNext;
      checkoutState.failNext = null;
      return Promise.reject(new OrderConflict(reason, checkoutState.failVariant));
    }
    const row = toRow(nextId++, o);
    checkoutState.orders.push({ input: o, row });
    // Like the real transaction: the cart is emptied and its coupon taken off.
    cartState.items = cartState.items.filter((i) => i.cartId !== o.cartId);
    const cart = cartState.carts.find((c) => c.id === o.cartId);
    if (cart) cart.couponId = null; // (no cart: entered by staff)
    return Promise.resolve(row);
  },
};

/** Same rules as the real orders.repository (its SQL is checked against MySQL, not here). */
const ofCustomer = (customerId: number) =>
  checkoutState.orders.map((o) => o.row).filter((r) => r.customerId === customerId);
export const fakeOrdersRepo: OrdersRepository = {
  list: (_db, customerId, statuses, page, limit) => {
    const all = ofCustomer(customerId)
      .filter((r) => !statuses || statuses.includes(r.status))
      .sort((a, b) => b.id - a.id);
    const rows = all.slice((page - 1) * limit, page * limit);
    return Promise.resolve({
      rows: rows.map((r) => ({ ...r, _count: { items: r.items.length } })),
      total: all.length,
    });
  },
  countByStatus: (_db, customerId) =>
    Promise.resolve(ofCustomer(customerId).map((r) => ({ status: r.status, count: 1 }))),
  saved: (_db, customerId, statuses) =>
    Promise.resolve(
      ofCustomer(customerId)
        .filter((r) => statuses.includes(r.status))
        .reduce(
          (sum, r) =>
            r.items.reduce(
              (s, i) => s + Math.max((i.compareAtPrice ?? 0) - i.unitPrice, 0) * i.quantity,
              sum + r.discount,
            ),
          0,
        ),
    ),
  changeStatus: (_db, c) => {
    const row = checkoutState.orders.find((o) => o.row.id === c.orderId)?.row;
    if (row?.status !== c.from) return Promise.resolve(false);
    row.status = c.to;
    if (c.paymentStatus !== undefined) row.paymentStatus = c.paymentStatus;
    if (c.courierName !== undefined) row.courierName = c.courierName;
    if (c.trackingCode !== undefined) row.trackingCode = c.trackingCode;
    row.history.push({ status: c.to, createdAt: new Date() });
    return Promise.resolve(true);
  },
  changeParcel: () => Promise.reject(new Error('not used here')),
};
