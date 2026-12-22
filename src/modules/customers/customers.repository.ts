import { Prisma, type PrismaClient } from '../../generated/prisma/client.js';
import { dhakaDate, dhakaDayStart } from '../../lib/dhaka-time.js';
import { readSearch } from '../admin/search.service.js';
import { likeLiteral } from '../catalog/products.repository.js';
import { type CustomerFilter, newSince, type Segment, SEGMENT_RULES } from './customers.schemas.js';

/**
 * One row per phone number, worked out from the orders (plan.md Phase 8). Only received orders
 * count: card orders never paid are not orders yet. The segment SQL follows `segmentOf`.
 */
type Db = Pick<PrismaClient, '$queryRaw'>;

export interface CustomerAggregate {
  phone: string;
  name: string;
  email: string | null;
  districtId: number;
  districtBn: string;
  districtEn: string;
  orders: number;
  spentPoisha: number;
  returned: number;
  firstAt: Date;
  lastAt: Date;
  segment: Segment;
  accountId: number | null;
  accountStatus: 'ACTIVE' | 'BLOCKED' | null;
}

const r = SEGMENT_RULES;
const customers = (now: Date) => Prisma.sql`
  WITH o AS (
    SELECT id, phone, name, email, districtId, status, total, receivedAt,
      ROW_NUMBER() OVER (PARTITION BY phone ORDER BY receivedAt DESC, id DESC) AS rn
    FROM orders WHERE receivedAt IS NOT NULL
  ),
  c AS (
    SELECT phone,
      CAST(SUM(status <> 'CANCELLED') AS SIGNED) AS orders,
      CAST(SUM(CASE WHEN status = 'DELIVERED' THEN total ELSE 0 END) AS SIGNED) AS spentPoisha,
      CAST(SUM(status = 'RETURNED') AS SIGNED) AS returned,
      MIN(receivedAt) AS firstAt,
      MAX(receivedAt) AS lastAt,
      SUBSTRING_INDEX(GROUP_CONCAT(email ORDER BY receivedAt DESC, id DESC SEPARATOR '\n'), '\n', 1) AS email
    FROM o GROUP BY phone
  ),
  s AS (
    SELECT c.*, l.name, l.districtId,
      CASE
        WHEN c.returned >= ${r.returnedOrders} THEN 'RETURNS'
        WHEN c.orders >= ${r.vipOrders} OR c.spentPoisha >= ${r.vipSpentPoisha} THEN 'VIP'
        WHEN c.orders < ${r.repeatOrders} OR c.firstAt >= ${newSince(now)} THEN 'NEW'
        ELSE 'REPEAT'
      END AS segment
    FROM c JOIN o l ON l.phone = c.phone AND l.rn = 1
  )`;

function where(filter: CustomerFilter & { phone?: string; phones?: readonly string[] }) {
  const parts: Prisma.Sql[] = [];
  if (filter.phone !== undefined) parts.push(Prisma.sql`s.phone = ${filter.phone}`);
  if (filter.phones !== undefined) {
    parts.push(
      filter.phones.length
        ? Prisma.sql`s.phone IN (${Prisma.join(filter.phones)})`
        : Prisma.sql`FALSE`,
    );
  }
  if (filter.district !== undefined) parts.push(Prisma.sql`s.districtId = ${filter.district}`);
  if (filter.segment !== undefined) parts.push(Prisma.sql`s.segment = ${filter.segment}`);
  if (filter.q !== undefined) {
    const { phone, words } = readSearch(filter.q);
    const any: Prisma.Sql[] = [Prisma.sql`email LIKE ${`%${likeLiteral(filter.q)}%`}`];
    if (phone) any.push(Prisma.sql`phone LIKE ${`%${phone}%`}`);
    if (words.length) {
      any.push(
        Prisma.sql`(${Prisma.join(
          words.map((w) => Prisma.sql`name LIKE ${`%${w}%`}`),
          ' AND ',
        )})`,
      );
    }
    const email = `%${likeLiteral(filter.q)}%`;
    parts.push(
      Prisma.sql`(s.phone IN (SELECT phone FROM orders WHERE receivedAt IS NOT NULL AND (${Prisma.join(any, ' OR ')}))
        OR s.phone IN (SELECT phone FROM customers WHERE phone IS NOT NULL AND email LIKE ${email}))`,
    );
  }
  return parts.length ? Prisma.sql`WHERE ${Prisma.join(parts, ' AND ')}` : Prisma.empty;
}

const num = (v: unknown) => Number(v ?? 0);

type RawRow = Omit<CustomerAggregate, 'orders' | 'spentPoisha' | 'returned'> & {
  orders: unknown;
  spentPoisha: unknown;
  returned: unknown;
};
const toAggregate = (row: RawRow): CustomerAggregate => ({
  ...row,
  districtId: num(row.districtId),
  orders: num(row.orders),
  spentPoisha: num(row.spentPoisha),
  returned: num(row.returned),
  accountId: row.accountId === null ? null : num(row.accountId),
});

export const customersRepository = {
  /** Newest last order first. Without `page` every match (export, SMS) up to `limit`. */
  async list(
    db: Db,
    filter: Parameters<typeof where>[0],
    page: { offset: number; limit: number },
    now = new Date(),
  ): Promise<CustomerAggregate[]> {
    const rows = await db.$queryRaw<RawRow[]>`
      ${customers(now)}
      SELECT s.phone, s.name, s.email, s.orders, s.spentPoisha, s.returned, s.firstAt, s.lastAt,
        s.segment, d.id AS districtId, d.nameBn AS districtBn, d.nameEn AS districtEn,
        a.id AS accountId, a.status AS accountStatus
      FROM s
      JOIN districts d ON d.id = s.districtId
      LEFT JOIN customers a ON a.phone = s.phone
      ${where(filter)}
      ORDER BY s.lastAt DESC, s.phone
      LIMIT ${page.limit} OFFSET ${page.offset}`;
    return rows.map(toAggregate);
  },

  async count(db: Db, filter: Parameters<typeof where>[0], now = new Date()): Promise<number> {
    const [row] = await db.$queryRaw<{ n: unknown }[]>`
      ${customers(now)} SELECT COUNT(*) AS n FROM s ${where(filter)}`;
    return num(row?.n);
  },

  /** The four cards of PDF 18. "This month" is the month in Bangladesh. */
  async kpis(db: Db, now: Date) {
    const monthStart = dhakaDayStart(`${dhakaDate(now).slice(0, 7)}-01`);
    const [[people], [delivered]] = await Promise.all([
      db.$queryRaw<{ total: unknown; fresh: unknown; repeaters: unknown }[]>`
        ${customers(now)}
        SELECT COUNT(*) AS total,
          CAST(COALESCE(SUM(firstAt >= ${monthStart}), 0) AS SIGNED) AS fresh,
          CAST(COALESCE(SUM(orders >= ${r.repeatOrders}), 0) AS SIGNED) AS repeaters
        FROM s`,
      db.$queryRaw<{ average: unknown }[]>`
        SELECT AVG(total) AS average FROM orders
        WHERE status = 'DELIVERED' AND receivedAt IS NOT NULL`,
    ]);
    const total = num(people?.total);
    return {
      totalCustomers: total,
      newThisMonth: num(people?.fresh),
      repeatRate: total ? Math.round((num(people?.repeaters) * 100) / total) : 0,
      averageOrderPoisha: Math.round(num(delivered?.average)),
    };
  },
};
