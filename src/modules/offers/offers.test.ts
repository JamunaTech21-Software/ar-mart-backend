import request from 'supertest';
import { describe, expect, it, vi } from 'vitest';

import { createApp } from '../../app.js';
import { staffCookie } from '../../test/staff-login.js';
import {
  CreateCouponBody,
  CreateFlashSaleBody,
  couponProblems,
  offerStatus,
  TAB_OF,
  UpdateCouponBody,
} from './offers.schemas.js';

vi.mock('../../lib/logger.js', () => import('../../test/logger-mock.js'));
vi.mock('../../lib/prisma.js', async () => ({
  prisma: (await import('../../test/fake-auth-db.js')).fakeDb,
}));

const now = new Date('2026-12-22T06:00:00Z');
const day = (d: string) => new Date(`2026-12-${d}T00:00:00+06:00`);

describe('status and tabs (PDF 19)', () => {
  const s = (o: Partial<Parameters<typeof offerStatus>[0]>) =>
    offerStatus({ isActive: true, startsAt: null, endsAt: null, used: 0, limit: null, ...o }, now);

  it('off, ended, used up, scheduled, running', () => {
    expect(s({})).toBe('ACTIVE');
    expect(s({ isActive: false, startsAt: day('30') })).toBe('OFF');
    expect(s({ endsAt: day('20') })).toBe('EXPIRED');
    expect(s({ endsAt: now })).toBe('EXPIRED');
    expect(s({ used: 500, limit: 500 })).toBe('USED_UP');
    expect(s({ startsAt: day('25') })).toBe('SCHEDULED');
    expect(s({ startsAt: now, endsAt: day('31') })).toBe('ACTIVE');
  });

  it('used up counts as expired; off is only under "All"', () => {
    expect(TAB_OF.USED_UP).toBe('expired');
    expect(TAB_OF.OFF).toBeNull();
  });
});

describe('coupon input', () => {
  const base = { code: ' winter50 ', type: 'FIXED', amount: 50 };

  it('code in capitals; defaults for the rest', () => {
    expect(CreateCouponBody.parse(base)).toEqual({
      code: 'WINTER50',
      type: 'FIXED',
      amount: 50,
      minOrder: 0,
      startsAt: null,
      endsAt: null,
      usageLimit: null,
      scope: 'ALL',
      categoryIds: [],
      productIds: [],
      isActive: true,
    });
    for (const code of ['AB', 'WIN TER', 'ঈদ১০০', '-ABC', 'A'.repeat(41)]) {
      expect([code, CreateCouponBody.safeParse({ ...base, code }).success]).toEqual([code, false]);
    }
  });

  it('dates need a time zone and become moments', () => {
    const c = CreateCouponBody.parse({ ...base, startsAt: '2026-12-15T00:00:00+06:00' });
    expect(c.startsAt?.toISOString()).toBe('2026-12-14T18:00:00.000Z');
    expect(CreateCouponBody.safeParse({ ...base, startsAt: '2026-12-15' }).success).toBe(false);
  });

  it('amounts, dates and scope make sense together', () => {
    const p = (o: object) =>
      couponProblems(CreateCouponBody.parse({ ...base, ...o })).map((x) => x.path);
    expect(p({})).toEqual([]);
    expect(p({ type: 'PERCENT', amount: 0 })).toEqual(['amount']);
    expect(p({ type: 'PERCENT', amount: 91 })).toEqual(['amount']);
    expect(p({ type: 'PERCENT', amount: 12.5 })).toEqual(['amount']);
    expect(p({ type: 'PERCENT', amount: 15 })).toEqual([]);
    expect(p({ amount: 0 })).toEqual(['amount']);
    expect(p({ amount: 0.001 })).toEqual(['amount']);
    expect(p({ type: 'FREE_DELIVERY', amount: 0 })).toEqual([]);
    expect(
      p({ startsAt: '2026-12-31T00:00:00+06:00', endsAt: '2026-12-15T00:00:00+06:00' }),
    ).toEqual(['endsAt']);
    expect(p({ scope: 'CATEGORIES' })).toEqual(['categoryIds']);
    expect(p({ scope: 'PRODUCTS', productIds: [3] })).toEqual([]);
  });

  it('a change needs at least one field', () => {
    expect(UpdateCouponBody.safeParse({}).success).toBe(false);
    expect(UpdateCouponBody.parse({ isActive: false })).toEqual({ isActive: false });
  });
});

describe('flash sale input', () => {
  const sale = {
    startsAt: '2026-12-22T12:00:00+06:00',
    endsAt: '2026-12-22T18:00:00+06:00',
    items: [{ variantId: 10, salePrice: 165, units: 50 }],
  };

  it('at least one size, each once, units and price above 0', () => {
    expect(CreateFlashSaleBody.parse(sale)).toMatchObject({ isActive: true, titleEn: null });
    expect(CreateFlashSaleBody.safeParse({ ...sale, items: [] }).success).toBe(false);
    expect(
      CreateFlashSaleBody.safeParse({ ...sale, items: [...sale.items, ...sale.items] }).success,
    ).toBe(false);
    expect(
      CreateFlashSaleBody.safeParse({ ...sale, items: [{ variantId: 10, salePrice: 0, units: 5 }] })
        .success,
    ).toBe(false);
    expect(
      CreateFlashSaleBody.safeParse({ ...sale, items: [{ variantId: 10, salePrice: 9, units: 0 }] })
        .success,
    ).toBe(false);
  });
});

describe('routes', () => {
  const app = createApp({ rateLimit: { windowMs: 60_000, max: 10_000 } });

  it('both roles; visitors get 401; bad input 400 before the database', async () => {
    expect((await request(app).get('/api/v1/admin/coupons')).status).toBe(401);
    expect((await request(app).post('/api/v1/admin/flash-sales').send({})).status).toBe(401);
    for (const role of ['OWNER', 'STORE_MANAGER'] as const) {
      const cookie = await staffCookie(role);
      const bad = await request(app)
        .post('/api/v1/admin/coupons')
        .set('Cookie', cookie)
        .send({ code: 'x' });
      expect([role, bad.status]).toEqual([role, 400]);
      const tab = await request(app).get('/api/v1/admin/coupons?tab=old').set('Cookie', cookie);
      expect(tab.status).toBe(400);
    }
  });
});
