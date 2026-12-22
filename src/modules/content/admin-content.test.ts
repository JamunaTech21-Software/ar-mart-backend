import request from 'supertest';
import { describe, expect, it, vi } from 'vitest';

import { createApp } from '../../app.js';
import { staffCookie } from '../../test/staff-login.js';
import {
  AnnouncementBody,
  CreateSlideBody,
  HOME_SECTION_KEYS,
  HomeSectionsBody,
  SlideOrderBody,
  slideStatus,
  UpdateSlideBody,
} from './admin-content.schemas.js';

vi.mock('../../lib/logger.js', () => import('../../test/logger-mock.js'));
vi.mock('../../lib/prisma.js', async () => ({
  prisma: (await import('../../test/fake-auth-db.js')).fakeDb,
}));

const now = new Date('2026-12-22T06:00:00Z');
const at = (d: string) => new Date(`2026-12-${d}T00:00:00+06:00`);

describe('slides (PDF 20)', () => {
  const slide = {
    headlineBn: 'খাঁটি মশলা, প্রতিদিনের রান্নায়',
    headlineEn: 'Pure spices for every day',
    desktopImagePath: 'banners/2026/12/a.jpg',
    mobileImagePath: 'banners/2026/12/b.webp',
  };

  it('status: off, ended, scheduled, active', () => {
    const s = (o: object) =>
      slideStatus({ isActive: true, startsAt: null, endsAt: null, ...o }, now);
    expect([
      s({}),
      s({ isActive: false }),
      s({ endsAt: at('20') }),
      s({ startsAt: at('25') }),
      s({ startsAt: at('01'), endsAt: at('31') }),
    ]).toEqual(['ACTIVE', 'OFF', 'ENDED', 'SCHEDULED', 'ACTIVE']);
  });

  it('defaults; empty texts become null; both pictures needed', () => {
    expect(CreateSlideBody.parse({ ...slide, subtitleEn: ' ', linkUrl: '' })).toMatchObject({
      subtitleEn: null,
      linkUrl: null,
      isActive: true,
      startsAt: null,
    });
    expect(CreateSlideBody.safeParse({ ...slide, mobileImagePath: undefined }).success).toBe(false);
    expect(CreateSlideBody.safeParse({ ...slide, headlineEn: ' ' }).success).toBe(false);
  });

  it('pictures only from the banners folder; links inside the shop or https', () => {
    for (const p of ['products/2026/12/a.jpg', 'banners/../../etc/passwd.jpg', 'banners/a.gif']) {
      expect([p, CreateSlideBody.safeParse({ ...slide, desktopImagePath: p }).success]).toEqual([
        p,
        false,
      ]);
    }
    for (const [link, ok] of [
      ['/category/spices', true],
      ['/offers', true],
      ['https://example.com/eid', true],
      ['http://example.com', false],
      ['javascript:alert(1)', false],
      ['category/spices', false],
    ] as const) {
      expect([link, CreateSlideBody.safeParse({ ...slide, linkUrl: link }).success]).toEqual([
        link,
        ok,
      ]);
    }
  });

  it('a change needs a field; an order lists each slide once', () => {
    expect(UpdateSlideBody.safeParse({}).success).toBe(false);
    expect(SlideOrderBody.safeParse({ ids: [3, 1, 3] }).success).toBe(false);
    expect(SlideOrderBody.parse({ ids: [3, 1, 2] }).ids).toEqual([3, 1, 2]);
  });
});

describe('sections and announcement bar', () => {
  const all = HOME_SECTION_KEYS.map((key) => ({ key, enabled: key !== 'TESTIMONIALS' }));

  it('all nine sections, each once', () => {
    expect(HomeSectionsBody.parse({ sections: [...all].reverse() }).sections[0]?.key).toBe(
      'TESTIMONIALS',
    );
    expect(HomeSectionsBody.safeParse({ sections: all.slice(1) }).success).toBe(false);
    expect(HomeSectionsBody.safeParse({ sections: [...all.slice(1), all[1]] }).success).toBe(false);
    expect(
      HomeSectionsBody.safeParse({ sections: [...all.slice(1), { key: 'BLOG', enabled: true }] })
        .success,
    ).toBe(false);
  });

  it('empty text is null; 300 characters at most', () => {
    expect(AnnouncementBody.parse({ textBn: '  ', textEn: 'Cash on delivery' })).toEqual({
      textBn: null,
      textEn: 'Cash on delivery',
      isActive: true,
    });
    expect(AnnouncementBody.safeParse({ textBn: 'ক'.repeat(301), textEn: null }).success).toBe(
      false,
    );
  });
});

describe('routes', () => {
  const app = createApp({ rateLimit: { windowMs: 60_000, max: 10_000 } });

  it('both roles; visitors 401; "order" is not read as a slide id', async () => {
    expect((await request(app).get('/api/v1/admin/hero-slides')).status).toBe(401);
    expect((await request(app).put('/api/v1/admin/home-sections').send({})).status).toBe(401);
    for (const role of ['OWNER', 'STORE_MANAGER'] as const) {
      const cookie = await staffCookie(role);
      const order = await request(app)
        .put('/api/v1/admin/hero-slides/order')
        .set('Cookie', cookie)
        .send({ ids: [] });
      expect([role, order.status, order.body.error.details[0].path]).toEqual([role, 400, 'ids']);
      const bad = await request(app)
        .post('/api/v1/admin/hero-slides')
        .set('Cookie', cookie)
        .send({ headlineEn: 'x' });
      expect(bad.status).toBe(400);
    }
  });
});
