import request from 'supertest';
import { describe, expect, it, vi } from 'vitest';

import { createApp } from '../../app.js';
import { staffCookie } from '../../test/staff-login.js';
import { SalesQuery } from './dashboard.schemas.js';
import { salesByDay } from './dashboard.service.js';

vi.mock('../../lib/logger.js', () => import('../../test/logger-mock.js'));
vi.mock('../../lib/prisma.js', async () => ({
  prisma: (await import('../../test/fake-auth-db.js')).fakeDb,
}));

describe('daily sales', () => {
  it('7, 14 or 30 days; 14 by default', () => {
    expect(SalesQuery.parse({}).days).toBe(14);
    expect(SalesQuery.parse({ days: '30' }).days).toBe(30);
    for (const days of ['0', '10', '31', 'x'])
      expect(SalesQuery.safeParse({ days }).success).toBe(false);
  });

  it('every Bangladesh day, oldest first, empty days as 0; today is last also after 18:00 UTC', async () => {
    // 20:30 UTC on 10 Dec is 02:30 on 11 Dec in Bangladesh.
    const now = new Date('2026-12-10T20:30:00Z');
    const db = {
      $queryRaw: vi.fn().mockResolvedValue([
        { day: '2026-12-11', orders: 2n, sales: 64_000n },
        { day: '2026-12-09', orders: 1n, sales: 12_050n },
      ]),
    } as unknown as Parameters<typeof salesByDay>[0];
    expect(await salesByDay(db, 7, now)).toEqual([
      { date: '2026-12-05', orders: 0, sales: 0 },
      { date: '2026-12-06', orders: 0, sales: 0 },
      { date: '2026-12-07', orders: 0, sales: 0 },
      { date: '2026-12-08', orders: 0, sales: 0 },
      { date: '2026-12-09', orders: 1, sales: 120.5 },
      { date: '2026-12-10', orders: 0, sales: 0 },
      { date: '2026-12-11', orders: 2, sales: 640 },
    ]);
  });
});

describe('routes', () => {
  const app = createApp({ rateLimit: { windowMs: 60_000, max: 10_000 } });

  it('visitors 401; a wrong range 400 for both roles', async () => {
    expect((await request(app).get('/api/v1/admin/dashboard')).status).toBe(401);
    expect((await request(app).get('/api/v1/admin/dashboard/sales/export')).status).toBe(401);
    for (const role of ['OWNER', 'STORE_MANAGER'] as const) {
      const res = await request(app)
        .get('/api/v1/admin/dashboard/sales?days=10')
        .set('Cookie', await staffCookie(role));
      expect([role, res.status]).toEqual([role, 400]);
    }
  });
});
