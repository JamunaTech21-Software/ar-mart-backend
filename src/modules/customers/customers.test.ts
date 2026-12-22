import request from 'supertest';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { createApp } from '../../app.js';
import type { PrismaClient } from '../../generated/prisma/client.js';
import { parseCsv } from '../../lib/csv.js';
import { resetFakeDb } from '../../test/fake-auth-db.js';
import { staffCookie } from '../../test/staff-login.js';
import { sendSms } from '../messaging/sms.service.js';
import type { CustomerAggregate } from './customers.repository.js';
import { CustomerSmsBody, CustomersQuery, segmentOf, smsParts } from './customers.schemas.js';
import {
  exportCustomers,
  sendCustomerSms,
  setBlocked,
  toCustomerRow,
} from './customers.service.js';

vi.mock('../../lib/logger.js', () => import('../../test/logger-mock.js'));
vi.mock('../../lib/prisma.js', async () => ({
  prisma: (await import('../../test/fake-auth-db.js')).fakeDb,
}));
vi.mock('../messaging/sms.service.js', () => ({ sendSms: vi.fn(() => Promise.resolve()) }));

/** The SQL is checked against MySQL in the live checks; here the repository is a list. */
const people: CustomerAggregate[] = [];
const asked: unknown[] = [];
vi.mock('./customers.repository.js', () => ({
  customersRepository: {
    list: (_db: unknown, filter: { phones?: string[] }, page: { limit: number }) => {
      asked.push(filter);
      const rows = filter.phones ? people.filter((p) => filter.phones?.includes(p.phone)) : people;
      return Promise.resolve(rows.slice(0, page.limit));
    },
    count: () => Promise.resolve(people.length),
    kpis: () =>
      Promise.resolve({ totalCustomers: 0, newThisMonth: 0, repeatRate: 0, averageOrderPoisha: 0 }),
  },
}));

const person = (phone: string, over: Partial<CustomerAggregate> = {}): CustomerAggregate => ({
  phone,
  name: 'Rahima Akter',
  email: null,
  districtId: 47,
  districtBn: 'ঢাকা',
  districtEn: 'Dhaka',
  orders: 1,
  spentPoisha: 32000,
  returned: 0,
  firstAt: new Date('2026-12-01T04:00:00Z'),
  lastAt: new Date('2026-12-10T19:00:00Z'),
  segment: 'NEW',
  accountId: null,
  accountStatus: null,
  ...over,
});

const smsSends: unknown[] = [];
const revoked: unknown[] = [];
const updates: unknown[] = [];
const accounts = new Map<string, number>();
const db = {
  customerSmsSend: {
    create: (args: unknown) => {
      smsSends.push(args);
      return Promise.resolve(args);
    },
  },
  customer: {
    findUnique: ({ where }: { where: { phone: string } }) => {
      const id = accounts.get(where.phone);
      return Promise.resolve(id === undefined ? null : { id });
    },
    update: (args: unknown) => {
      updates.push(args);
      return args;
    },
  },
  refreshToken: {
    updateMany: (args: unknown) => {
      revoked.push(args);
      return args;
    },
  },
  $transaction: (ops: unknown[]) => Promise.resolve(ops),
} as unknown as PrismaClient;

beforeEach(() => {
  resetFakeDb();
  people.length = 0;
  asked.length = 0;
  smsSends.length = 0;
  revoked.length = 0;
  updates.length = 0;
  accounts.clear();
  vi.mocked(sendSms).mockClear();
  vi.mocked(sendSms).mockImplementation(() => Promise.resolve());
});

describe('segments', () => {
  it('returns first, then VIP, new and repeat, with the rules of plan.md', () => {
    const now = new Date('2026-12-22T06:00:00Z');
    const old = new Date('2026-10-01T06:00:00Z');
    const c = (orders: number, spentTaka: number, returned = 0, firstAt = old) =>
      segmentOf({ orders, spentPoisha: spentTaka * 100, returned, firstAt }, now);
    // The rows of PDF 18: Rahima, Farzana, Nusrat, Tanvir (first order 10 Dec), Mahmudul, Sabbir.
    expect([
      c(4, 3_120),
      c(6, 4_410),
      c(9, 7_840),
      c(2, 920, 0, new Date('2026-12-10T08:00:00Z')),
      c(1, 320),
      c(3, 1_200, 2),
    ]).toEqual(['REPEAT', 'REPEAT', 'VIP', 'NEW', 'NEW', 'RETURNS']);
    expect([
      c(8, 0),
      c(1, 7_500),
      c(0, 0),
      c(2, 0, 1),
      c(2, 0, 0, new Date('2026-11-21T06:00:00Z')),
    ]).toEqual(['VIP', 'VIP', 'NEW', 'REPEAT', 'REPEAT']);
  });

  it('a row: Taka, dates and account flags', () => {
    const row = toCustomerRow(person('01712345678', { accountId: 3, accountStatus: 'BLOCKED' }));
    expect(row).toMatchObject({
      totalSpent: 320,
      district: { id: 47, nameEn: 'Dhaka' },
      lastOrderAt: '2026-12-10T19:00:00.000Z',
      hasAccount: true,
      blocked: true,
    });
  });
});

describe('input', () => {
  it('filters: empty values are ignored; segment and district are checked', () => {
    expect(CustomersQuery.parse({ q: ' ', district: '', segment: '' })).toEqual({
      page: 1,
      limit: 20,
    });
    expect(CustomersQuery.safeParse({ segment: 'GOLD' }).success).toBe(false);
    expect(CustomersQuery.safeParse({ district: 'x' }).success).toBe(false);
  });

  it('SMS: either phones or a filter; phones in any form; 480 characters', () => {
    const ok = CustomerSmsBody.parse({ text: ' Hi ', phones: ['+880 1712-345678'] });
    expect(ok).toEqual({ text: 'Hi', phones: ['01712345678'] });
    expect(CustomerSmsBody.safeParse({ text: 'Hi' }).success).toBe(false);
    expect(
      CustomerSmsBody.safeParse({ text: 'Hi', phones: ['01712345678'], filter: {} }).success,
    ).toBe(false);
    expect(CustomerSmsBody.safeParse({ text: 'x'.repeat(481), filter: {} }).success).toBe(false);
    expect(CustomerSmsBody.safeParse({ text: 'Hi', phones: ['12345'] }).success).toBe(false);
  });

  it('SMS parts: English 160 / 153, Bangla 70 / 67', () => {
    expect([
      smsParts('a'.repeat(160)),
      smsParts('a'.repeat(161)),
      smsParts('a'.repeat(306)),
    ]).toEqual([1, 2, 2]);
    expect([smsParts('ক'.repeat(70)), smsParts('ক'.repeat(71)), smsParts('ক'.repeat(135))]).toEqual(
      [1, 2, 3],
    );
  });
});

describe('send SMS', () => {
  const run = (body: object) => sendCustomerSms(db, 7, CustomerSmsBody.parse(body));

  it('each number once; blocked accounts and unknown numbers are skipped; the send is saved', async () => {
    people.push(
      person('01712345678'),
      person('01812345678', { accountId: 2, accountStatus: 'BLOCKED' }),
      person('01912345678', { accountId: 3, accountStatus: 'ACTIVE' }),
    );
    const res = await run({
      text: 'Eid offer',
      phones: ['01712345678', '+8801712345678', '01812345678', '01912345678', '01612345678'],
    });
    expect(res).toEqual({ recipients: 4, sent: 2, failed: 0, skipped: 2, parts: 1 });
    expect(
      vi
        .mocked(sendSms)
        .mock.calls.map((c) => c[0])
        .sort(),
    ).toEqual(['01712345678', '01912345678']);
    expect(smsSends).toEqual([
      { data: { adminUserId: 7, text: 'Eid offer', recipients: 4, sent: 2, failed: 0 } },
    ]);
  });

  it('a failed SMS is counted and the others still go', async () => {
    people.push(person('01712345678'), person('01812345678'), person('01912345678'));
    vi.mocked(sendSms).mockImplementation((to) =>
      to === '01812345678' ? Promise.reject(new Error('gateway down')) : Promise.resolve(),
    );
    const res = await run({ text: 'Hi', filter: { segment: 'NEW' } });
    expect(res).toMatchObject({ recipients: 3, sent: 2, failed: 1, skipped: 0 });
    expect(asked[0]).toEqual({ segment: 'NEW' });
  });

  it('a filter with more than 500 customers sends nothing', async () => {
    for (let i = 0; i < 501; i++) people.push(person(`017${String(10_000_000 + i)}`));
    await expect(run({ text: 'Hi', filter: {} })).rejects.toMatchObject({
      status: 400,
      details: { total: 501, max: 500 },
    });
    expect(sendSms).not.toHaveBeenCalled();
    expect(smsSends).toHaveLength(0);
  });
});

describe('block and export', () => {
  it('blocking ends every login of the account; unblocking does not touch logins', async () => {
    accounts.set('01712345678', 5);
    // The page afterwards needs the real database; the change itself is what is checked here.
    await setBlocked(db, 7, '01712345678', true).catch(() => null);
    expect(updates[0]).toMatchObject({
      where: { id: 5 },
      data: { status: 'BLOCKED', statusChangedById: 7 },
    });
    expect(revoked[0]).toMatchObject({ where: { customerId: 5, revokedAt: null } });
    await setBlocked(db, 7, '01712345678', false).catch(() => null);
    expect(updates[1]).toMatchObject({ data: { status: 'ACTIVE' } });
    expect(revoked).toHaveLength(1);
  });

  it('a guest has no account to block → 404', async () => {
    await expect(setBlocked(db, 7, '01712345678', true)).rejects.toMatchObject({ status: 404 });
  });

  it('CSV: phone stays text, Bangla stays, customer text cannot be a formula', async () => {
    people.push(
      person('01712345678', { name: '=HYPERLINK("x")', segment: 'RETURNS', returned: 2 }),
      person('01812345678', { name: 'রহিমা', accountId: 1, accountStatus: 'ACTIVE' }),
    );
    const csv = await exportCustomers(db, {});
    expect(csv.startsWith('\uFEFF')).toBe(true);
    const rows = parseCsv(csv);
    expect(rows[0]?.[0]).toBe('Customer');
    expect(rows[1]).toEqual([
      '=HYPERLINK("x")',
      '01712-345678',
      '',
      'Dhaka',
      '1',
      '320',
      '2',
      '2026-12-01',
      '2026-12-11',
      'Returned twice',
      'No',
    ]);
    expect(csv).toContain(`"'=HYPERLINK(""x"")"`);
    expect(rows[2]?.[0]).toBe('রহিমা');
    expect(rows[2]?.at(-1)).toBe('Active');
  });
});

describe('routes', () => {
  const app = createApp({ rateLimit: { windowMs: 60_000, max: 10_000 } });

  it('both roles may use them; bad phone → 400; SMS body checked', async () => {
    for (const role of ['OWNER', 'STORE_MANAGER'] as const) {
      const cookie = await staffCookie(role);
      const bad = await request(app).get('/api/v1/admin/customers/12345').set('Cookie', cookie);
      expect([role, bad.status]).toEqual([role, 400]);
      const sms = await request(app)
        .post('/api/v1/admin/customers/sms')
        .set('Cookie', cookie)
        .send({ text: '' });
      expect(sms.status).toBe(400);
    }
    expect((await request(app).get('/api/v1/admin/customers')).status).toBe(401);
  });

  it('the manual order lookup still answers on /customers/lookup', async () => {
    const res = await request(app)
      .get('/api/v1/admin/customers/lookup?phone=x')
      .set('Cookie', await staffCookie());
    expect(res.status).toBe(400);
    expect(res.body.error.details[0]).toMatchObject({ location: 'query', path: 'phone' });
  });
});
