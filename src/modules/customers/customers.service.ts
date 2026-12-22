import type { z } from 'zod';

import type { PrismaClient } from '../../generated/prisma/client.js';
import { toCsv } from '../../lib/csv.js';
import { dhakaDate } from '../../lib/dhaka-time.js';
import { badRequest, notFound } from '../../lib/http/errors.js';
import { logger } from '../../lib/logger.js';
import { toTaka } from '../../lib/money.js';
import { sendSms } from '../messaging/sms.service.js';
import { NEWEST, ROW, toRow } from '../orders/admin-orders.service.js';
import { type CustomerAggregate, customersRepository } from './customers.repository.js';
import {
  type CustomerExportQuery,
  type CustomerFilter,
  type CustomerPageSchema,
  type CustomerRow,
  type CustomerSmsBody,
  type CustomerSmsResultSchema,
  type CustomersQuery,
  MAX_EXPORT_CUSTOMERS,
  MAX_SMS_RECIPIENTS,
  smsParts,
} from './customers.schemas.js';

/** Customers page and customer page of the admin (PDF 18, plan.md P8-BE-01 to 03). */
type Db = PrismaClient;

export const toCustomerRow = (c: CustomerAggregate): CustomerRow => ({
  phone: c.phone,
  name: c.name,
  email: c.email,
  district: { id: c.districtId, nameBn: c.districtBn, nameEn: c.districtEn },
  orders: c.orders,
  totalSpent: toTaka(c.spentPoisha),
  returned: c.returned,
  firstOrderAt: c.firstAt.toISOString(),
  lastOrderAt: c.lastAt.toISOString(),
  segment: c.segment,
  hasAccount: c.accountId !== null,
  blocked: c.accountStatus === 'BLOCKED',
});

/** GET /admin/customers */
export async function listCustomers(
  db: Db,
  query: z.output<typeof CustomersQuery>,
  now = new Date(),
) {
  const { page, limit, ...filter } = query;
  const [rows, total, kpis] = await Promise.all([
    customersRepository.list(db, filter, { offset: (page - 1) * limit, limit }, now),
    customersRepository.count(db, filter, now),
    customersRepository.kpis(db, now),
  ]);
  const { averageOrderPoisha, ...cards } = kpis;
  return {
    rows: rows.map(toCustomerRow),
    total,
    kpis: { ...cards, averageOrderValue: toTaka(averageOrderPoisha) },
  };
}

const PLACE = { select: { id: true, nameBn: true, nameEn: true } } as const;
const MAX_PAGE_ORDERS = 200;

/** GET /admin/customers/:phone */
export async function customerPage(
  db: Db,
  phone: string,
): Promise<z.infer<typeof CustomerPageSchema>> {
  const received = { phone, receivedAt: { not: null } };
  const [[summary], orders, orderCount, last, account, delivered] = await Promise.all([
    customersRepository.list(db, { phone }, { offset: 0, limit: 1 }),
    db.order.findMany({ where: received, orderBy: NEWEST, take: MAX_PAGE_ORDERS, select: ROW }),
    db.order.count({ where: received }),
    db.order.findFirst({
      where: received,
      orderBy: NEWEST,
      select: { division: PLACE, district: PLACE, thana: PLACE, addressLine: true },
    }),
    db.customer.findUnique({
      where: { phone },
      select: {
        id: true,
        name: true,
        email: true,
        status: true,
        createdAt: true,
        lastLoginAt: true,
        statusChangedAt: true,
        statusChangedBy: { select: { name: true } },
        addresses: {
          orderBy: [{ isDefault: 'desc' }, { id: 'desc' }],
          select: {
            id: true,
            label: true,
            recipientName: true,
            phone: true,
            division: PLACE,
            district: PLACE,
            thana: PLACE,
            addressLine: true,
            isDefault: true,
          },
        },
      },
    }),
    db.order.aggregate({
      where: { ...received, status: 'DELIVERED' },
      _avg: { total: true },
    }),
  ]);
  if (!summary || !last) throw notFound('No orders from this phone number');
  return {
    customer: toCustomerRow(summary),
    averageOrderValue: toTaka(Math.round(delivered._avg.total ?? 0)),
    lastAddress: last,
    account: account && {
      ...account,
      createdAt: account.createdAt.toISOString(),
      lastLoginAt: account.lastLoginAt?.toISOString() ?? null,
      statusChangedAt: account.statusChangedAt?.toISOString() ?? null,
      statusChangedBy: account.statusChangedBy?.name ?? null,
    },
    orders: orders.map(toRow),
    orderCount,
  };
}

/** PATCH /admin/customers/:phone — a blocked account is signed out and cannot sign in or order. */
export async function setBlocked(db: Db, staffId: number, phone: string, blocked: boolean) {
  const account = await db.customer.findUnique({ where: { phone }, select: { id: true } });
  if (!account) throw notFound('This customer has no account, so there is nothing to block');
  const now = new Date();
  await db.$transaction([
    db.customer.update({
      where: { id: account.id },
      data: {
        status: blocked ? 'BLOCKED' : 'ACTIVE',
        statusChangedAt: now,
        statusChangedById: staffId,
      },
    }),
    ...(blocked
      ? [
          db.refreshToken.updateMany({
            where: { customerId: account.id, revokedAt: null },
            data: { revokedAt: now },
          }),
        ]
      : []),
  ]);
  logger.info({ customerId: account.id, blocked, byStaffId: staffId }, 'Customer account changed');
  return customerPage(db, phone);
}

const word = (s: string) => s.charAt(0) + s.slice(1).toLowerCase();
const SEGMENT_NAMES = { NEW: 'New', REPEAT: 'Repeat', VIP: 'VIP', RETURNS: 'Returned twice' };

/** GET /admin/customers/export */
export async function exportCustomers(db: Db, filter: z.output<typeof CustomerExportQuery>) {
  const rows = await customersRepository.list(db, filter, {
    offset: 0,
    limit: MAX_EXPORT_CUSTOMERS,
  });
  return toCsv([
    [
      'Customer',
      'Phone',
      'Email',
      'District',
      'Orders',
      'Total spent',
      'Returned',
      'First order',
      'Last order',
      'Segment',
      'Account',
    ],
    ...rows.map((c) => [
      c.name,
      // With a dash Excel keeps it as text; 01712345678 would become the number 1712345678.
      `${c.phone.slice(0, 5)}-${c.phone.slice(5)}`,
      c.email,
      c.districtEn,
      c.orders,
      toTaka(c.spentPoisha),
      c.returned,
      dhakaDate(c.firstAt),
      dhakaDate(c.lastAt),
      SEGMENT_NAMES[c.segment],
      c.accountStatus === null ? 'No' : word(c.accountStatus),
    ]),
  ]);
}

/** At most this many messages go out at the same moment. */
const AT_ONCE = 5;

/** POST /admin/customers/sms — the ticked customers or everyone of a filter. */
export async function sendCustomerSms(
  db: Db,
  staffId: number,
  body: z.output<typeof CustomerSmsBody>,
): Promise<z.infer<typeof CustomerSmsResultSchema>> {
  const asked = body.phones ? [...new Set(body.phones)] : null;
  const filter: CustomerFilter & { phones?: string[] } = asked
    ? { phones: asked }
    : (body.filter ?? {});
  const found = await customersRepository.list(db, filter, {
    offset: 0,
    limit: MAX_SMS_RECIPIENTS + 1,
  });
  if (!asked && found.length > MAX_SMS_RECIPIENTS) {
    const total = await customersRepository.count(db, filter);
    throw badRequest(
      `This filter has ${String(total)} customers. Send to at most ${String(MAX_SMS_RECIPIENTS)} at a time`,
      { total, max: MAX_SMS_RECIPIENTS },
    );
  }
  const to = found.filter((c) => c.accountStatus !== 'BLOCKED').map((c) => c.phone);
  let sent = 0;
  let failed = 0;
  for (let i = 0; i < to.length; i += AT_ONCE) {
    const results = await Promise.allSettled(
      to.slice(i, i + AT_ONCE).map((phone) => sendSms(phone, body.text)),
    );
    for (const r of results) {
      if (r.status === 'fulfilled') sent++;
      else failed++;
    }
  }
  if (failed) logger.warn({ failed, byStaffId: staffId }, 'Some customer SMS failed');
  const recipients = asked ? asked.length : found.length;
  await db.customerSmsSend.create({
    data: { adminUserId: staffId, text: body.text, recipients, sent, failed },
  });
  return { recipients, sent, failed, skipped: recipients - to.length, parts: smsParts(body.text) };
}
