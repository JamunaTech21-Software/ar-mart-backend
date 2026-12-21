import type {
  OrderStatus,
  PaymentMethod,
  Prisma,
  PrismaClient,
} from '../../generated/prisma/client.js';
import { notifyNewOrder, notifyStock } from '../admin/notifications.events.js';

/** Database work for placing orders, kept apart so tests can replace it. */
type Db = PrismaClient;

export interface NewOrderLine {
  productId: number;
  variantId: number;
  flashSaleItemId: number | null;
  productNameBn: string;
  productNameEn: string;
  variantLabelBn: string;
  variantLabelEn: string;
  sku: string;
  imagePath: string | null;
  unitPrice: number;
  compareAtPrice: number | null;
  quantity: number;
  /** Pre-order: stock goes down only by what is there (never below 0). */
  isPreorder: boolean;
}

export interface NewOrder {
  checkoutId: string;
  confirmationTokenHash: string;
  customerId: number | null;
  name: string;
  phone: string;
  email: string | null;
  divisionId: number;
  districtId: number;
  thanaId: number;
  addressLine: string;
  zone: {
    id: number;
    nameBn: string;
    nameEn: string;
    etaBn: string;
    etaEn: string;
    etaDays: number;
  };
  subtotal: number;
  discount: number;
  deliveryCharge: number;
  total: number;
  coupon: { id: number; code: string } | null;
  paymentMethod: PaymentMethod;
  status: OrderStatus;
  paymentDueAt: Date | null;
  note: string | null;
  ip: string | null;
  /** The cart it came from (emptied); null for orders entered by staff. */
  cartId: number | null;
  /** The staff member who entered it for a phone customer; null = placed in the shop. */
  adminUserId: number | null;
  lines: NewOrderLine[];
}

/** Thrown inside the transaction (it rolls back); the service turns them into 409s. */
export class OrderConflict extends Error {
  constructor(
    public readonly reason: 'STOCK' | 'FLASH_SALE' | 'COUPON_USED_UP' | 'COUPON_USED_BY_PHONE',
    public readonly variantId?: number,
  ) {
    super(reason);
    this.name = 'OrderConflict';
  }
}

const ORDER_SELECT = {
  id: true,
  orderNo: true,
  checkoutId: true,
  paymentDueAt: true,
  customerId: true,
  status: true,
  paymentStatus: true,
  paymentMethod: true,
  createdAt: true,
  name: true,
  phone: true,
  email: true,
  addressLine: true,
  divisionId: true,
  districtId: true,
  thanaId: true,
  zoneNameBn: true,
  zoneNameEn: true,
  zoneEtaBn: true,
  zoneEtaEn: true,
  etaDays: true,
  courierName: true,
  trackingCode: true,
  subtotal: true,
  discount: true,
  deliveryCharge: true,
  total: true,
  couponCode: true,
  note: true,
  confirmationTokenHash: true,
  history: {
    where: { isInternal: false },
    orderBy: { id: 'asc' },
    select: { status: true, createdAt: true },
  },
  items: {
    orderBy: { id: 'asc' },
    select: {
      productId: true,
      variantId: true,
      productNameBn: true,
      productNameEn: true,
      variantLabelBn: true,
      variantLabelEn: true,
      sku: true,
      imagePath: true,
      unitPrice: true,
      compareAtPrice: true,
      quantity: true,
      lineTotal: true,
      isPreorder: true,
    },
  },
} satisfies Prisma.OrderSelect;
export type OrderRow = Prisma.OrderGetPayload<{ select: typeof ORDER_SELECT }>;

const isDuplicate = (e: unknown, field?: string) => {
  const err = e as { code?: unknown; meta?: { target?: unknown; constraint?: unknown } } | null;
  if (err?.code !== 'P2002') return false;
  return field === undefined || JSON.stringify(err.meta ?? {}).includes(field);
};

export const checkoutRepository = {
  findByCheckoutId: (db: Db, checkoutId: string): Promise<OrderRow | null> =>
    db.order.findUnique({ where: { checkoutId }, select: ORDER_SELECT }),

  findByOrderNo: (db: Db, orderNo: string): Promise<OrderRow | null> =>
    db.order.findUnique({ where: { orderNo }, select: ORDER_SELECT }),

  findByOrderNos: (db: Db, orderNos: readonly string[]): Promise<OrderRow[]> =>
    db.order.findMany({ where: { orderNo: { in: [...orderNos] } }, select: ORDER_SELECT }),

  /**
   * One transaction: take stock (conditional, so the last unit can't be sold twice), count flash-sale
   * units, use the coupon (usage limit and one use per phone), write the order with its items and
   * first status, empty the cart. Any conflict rolls everything back.
   * Returns null if another request with the same checkoutId won the race.
   */
  placeOrder: async (db: Db, o: NewOrder): Promise<OrderRow | null> => {
    try {
      return await db.$transaction(async (tx) => {
        // Always in the same order, so two orders with the same products can't block each other.
        const lines = [...o.lines].sort((a, b) => a.variantId - b.variantId);
        const taken = new Map<NewOrderLine, number>();
        for (const l of lines) {
          if (l.isPreorder) {
            const [row] = await tx.$queryRaw<
              { stock: number }[]
            >`SELECT stock FROM product_variants WHERE id = ${l.variantId} FOR UPDATE`;
            if (!row) throw new OrderConflict('STOCK', l.variantId); // deleted a moment ago
            const take = Math.min(Math.max(row.stock, 0), l.quantity);
            if (take > 0) {
              await tx.productVariant.updateMany({
                where: { id: l.variantId },
                data: { stock: { decrement: take } },
              });
            }
            taken.set(l, take);
          } else {
            const took = await tx.productVariant.updateMany({
              where: { id: l.variantId, stock: { gte: l.quantity } },
              data: { stock: { decrement: l.quantity } },
            });
            if (took.count === 0) throw new OrderConflict('STOCK', l.variantId);
          }
          if (l.flashSaleItemId !== null) {
            const sold =
              await tx.$executeRaw`UPDATE flash_sale_items SET soldCount = soldCount + ${l.quantity}
              WHERE id = ${l.flashSaleItemId} AND soldCount + ${l.quantity} <= quantityLimit`;
            if (sold === 0) throw new OrderConflict('FLASH_SALE', l.variantId);
          }
        }
        if (o.coupon) {
          const used = await tx.$executeRaw`UPDATE coupons SET usedCount = usedCount + 1
            WHERE id = ${o.coupon.id} AND (usageLimit IS NULL OR usedCount < usageLimit)`;
          if (used === 0) throw new OrderConflict('COUPON_USED_UP');
        }
        const created = await tx.order.create({
          data: {
            checkoutId: o.checkoutId,
            confirmationTokenHash: o.confirmationTokenHash,
            customerId: o.customerId,
            name: o.name,
            phone: o.phone,
            email: o.email,
            divisionId: o.divisionId,
            districtId: o.districtId,
            thanaId: o.thanaId,
            addressLine: o.addressLine,
            zoneId: o.zone.id,
            zoneNameBn: o.zone.nameBn,
            zoneNameEn: o.zone.nameEn,
            zoneEtaBn: o.zone.etaBn,
            zoneEtaEn: o.zone.etaEn,
            etaDays: o.zone.etaDays,
            subtotal: o.subtotal,
            discount: o.discount,
            deliveryCharge: o.deliveryCharge,
            total: o.total,
            couponId: o.coupon?.id ?? null,
            couponCode: o.coupon?.code ?? null,
            paymentMethod: o.paymentMethod,
            status: o.status,
            receivedAt: o.status === 'AWAITING_PAYMENT' ? null : new Date(),
            paymentDueAt: o.paymentDueAt,
            note: o.note,
            ip: o.ip,
            items: {
              create: o.lines.map((l) => ({
                productId: l.productId,
                variantId: l.variantId,
                flashSaleItemId: l.flashSaleItemId,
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
                stockTaken: taken.get(l) ?? l.quantity,
              })),
            },
            history: {
              create: [
                {
                  status: o.status === 'CONFIRMED' ? 'PENDING' : o.status,
                  note: 'Order placed',
                  adminUserId: o.adminUserId,
                },
                // Staff confirmed it on the phone while entering it.
                ...(o.status === 'CONFIRMED'
                  ? [{ status: o.status, adminUserId: o.adminUserId }]
                  : []),
              ],
            },
          },
          select: { id: true },
        });
        if (o.coupon) {
          try {
            await tx.couponRedemption.create({
              data: { couponId: o.coupon.id, phone: o.phone, orderId: created.id },
            });
          } catch (e) {
            if (isDuplicate(e)) throw new OrderConflict('COUPON_USED_BY_PHONE');
            throw e;
          }
        }
        await tx.order.update({
          where: { id: created.id },
          data: { orderNo: `AR-${String(10000 + created.id)}` },
        });
        // Card orders are announced when they are paid (payments.repository); their stock is taken now.
        if (o.status === 'PENDING') await notifyNewOrder(tx, created.id);
        await notifyStock(
          tx,
          created.id,
          lines.map((l) => ({ variantId: l.variantId, taken: taken.get(l) ?? l.quantity })),
        );
        if (o.cartId !== null) {
          await tx.cartItem.deleteMany({ where: { cartId: o.cartId } });
          await tx.cart.update({
            where: { id: o.cartId },
            data: { couponId: null, updatedAt: new Date() },
          });
        }
        return tx.order.findUniqueOrThrow({ where: { id: created.id }, select: ORDER_SELECT });
      });
    } catch (e) {
      if (isDuplicate(e, 'checkoutId')) return null;
      throw e;
    }
  },
};
export type CheckoutRepository = typeof checkoutRepository;
