import type { z } from 'zod';

import type { Prisma, PrismaClient } from '../../generated/prisma/client.js';
import { toTaka } from '../../lib/money.js';
import { likeLiteral } from '../catalog/products.repository.js';
import { publicUrlFor } from '../uploads/storage.service.js';
import type { AdminSearchSchema } from './search.schemas.js';

type Db = Pick<PrismaClient, 'order' | 'product' | 'customer'>;
const LIMIT = 5;

/** What the typed text could be. `#ar-10482` and `10482` → order AR-10482; `+880 1712…` → 01712…. */
export function readSearch(q: string) {
  const orderDigits = /^#?\s*(?:ar\s*-?\s*)?(\d+)$/i.exec(q)?.[1];
  const digits = /^[+\d][\d\s\-().]*$/.test(q)
    ? q.replace(/\D/g, '').replace(/^880/, '0').replace(/^00/, '0')
    : '';
  return {
    orderNo: orderDigits === undefined ? null : `AR-${orderDigits}`,
    phone: digits.length >= 3 ? digits : null,
    words: [...new Set(q.split(/\s+/).filter(Boolean))].slice(0, 5).map(likeLiteral),
  };
}

/** The exact match first, then the others, without repeating it. */
const exactFirst = <T extends { id: number }>(exact: T | null, others: T[]): T[] =>
  [...(exact ? [exact] : []), ...others.filter((o) => o.id !== exact?.id)].slice(0, LIMIT);

/** Search box in the top bar (PDF 12). Every typed word must match. */
export async function adminSearch(db: Db, q: string): Promise<z.infer<typeof AdminSearchSchema>> {
  const { orderNo, phone, words } = readSearch(q);

  const orderSelect = {
    id: true,
    orderNo: true,
    name: true,
    phone: true,
    total: true,
    status: true,
    createdAt: true,
  } satisfies Prisma.OrderSelect;
  const productSelect = {
    id: true,
    nameBn: true,
    nameEn: true,
    status: true,
    defaultVariantId: true,
    variants: {
      orderBy: [{ sortOrder: 'asc' }, { id: 'asc' }],
      select: { id: true, sku: true },
    },
    images: { orderBy: { sortOrder: 'asc' }, take: 1, select: { path: true } },
  } satisfies Prisma.ProductSelect;
  const newest = { orderBy: { id: 'desc' }, take: LIMIT } as const;

  const [order, orders, product, products, customers] = await Promise.all([
    orderNo ? db.order.findUnique({ where: { orderNo }, select: orderSelect }) : null,
    db.order.findMany({
      where: {
        OR: [
          ...(orderNo ? [{ orderNo: { startsWith: orderNo } }] : []),
          ...(phone ? [{ phone: { contains: phone } }] : []),
          { AND: words.map((w) => ({ name: { contains: w } })) },
        ],
      },
      ...newest,
      select: orderSelect,
    }),
    db.product.findFirst({ where: { variants: { some: { sku: q } } }, select: productSelect }),
    db.product.findMany({
      where: {
        AND: words.map((w) => ({
          OR: [
            { nameEn: { contains: w } },
            { nameBn: { contains: w } },
            { variants: { some: { sku: { contains: w } } } },
          ],
        })),
      },
      orderBy: [{ soldCount: 'desc' }, { id: 'desc' }],
      take: LIMIT,
      select: productSelect,
    }),
    db.customer.findMany({
      where: {
        OR: [
          ...(phone ? [{ phone: { contains: phone } }] : []),
          {
            AND: words.map((w) => ({
              OR: [{ name: { contains: w } }, { email: { contains: w } }],
            })),
          },
        ],
      },
      ...newest,
      select: { id: true, name: true, phone: true, email: true },
    }),
  ]);

  const typed = q.toLowerCase();
  return {
    orders: exactFirst(order, orders).map((o) => ({
      orderNo: o.orderNo ?? '',
      customerName: o.name,
      phone: o.phone,
      total: toTaka(o.total),
      status: o.status,
      createdAt: o.createdAt.toISOString(),
    })),
    products: exactFirst(product, products).map((p) => {
      const variant =
        p.variants.find((v) => v.sku.toLowerCase() === typed) ??
        p.variants.find((v) => v.sku.toLowerCase().includes(typed)) ??
        p.variants.find((v) => v.id === p.defaultVariantId) ??
        p.variants[0];
      const image = p.images[0];
      return {
        id: p.id,
        nameBn: p.nameBn,
        nameEn: p.nameEn,
        sku: variant?.sku ?? null,
        imageUrl: image ? publicUrlFor(image.path) : null,
        status: p.status,
      };
    }),
    customers,
  };
}
