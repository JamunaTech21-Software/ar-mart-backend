import request from 'supertest';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { createApp } from '../../app.js';
import { prisma } from '../../lib/prisma.js';
import { logLines } from '../../test/logger-mock.js';
import { whatsappUrl } from './store-info.service.js';

vi.mock('../../lib/logger.js', () => import('../../test/logger-mock.js'));
vi.mock('../../lib/prisma.js', () => ({
  prisma: { storeInfo: { findUnique: vi.fn() }, announcementBar: { findUnique: vi.fn() } },
}));

const INFO = {
  id: 1,
  taglineBn: 'খাঁটি মানের নিশ্চয়তা',
  taglineEn: 'Guaranteed purity',
  hotline: '09600-000000',
  whatsapp: '01700-000000',
  email: 'support@armart.example',
  addressBn: 'ঢাকা',
  addressEn: 'Dhaka',
  socialLinks: [{ platform: 'facebook', url: 'https://www.facebook.com/' }],
  footerColumns: [
    {
      titleBn: 'সহায়তা',
      titleEn: 'Help',
      links: [{ labelBn: 'অর্ডার ট্র্যাক', labelEn: 'Track order', href: '/track-order' }],
    },
  ],
  deliveryHighlights: [
    {
      icon: 'truck',
      titleBn: 'ঢাকার ভিতরে ৳৬০',
      titleEn: 'Inside Dhaka ৳60',
      textBn: '২৪ ঘণ্টায়',
      textEn: 'In 24 hours',
    },
  ],
  updatedAt: new Date(),
};
const BAR = {
  id: 1,
  textBn: 'সারা বাংলাদেশে ক্যাশ অন ডেলিভারি',
  textEn: 'Cash on delivery',
  isActive: true,
  updatedAt: new Date(),
};

describe('GET /api/v1/store-info', () => {
  const app = createApp();
  beforeEach(() => {
    logLines.length = 0;
    vi.mocked(prisma.storeInfo.findUnique).mockResolvedValue(INFO);
    vi.mocked(prisma.announcementBar.findUnique).mockResolvedValue(BAR);
  });

  it('returns contact details, footer, delivery box and announcement', async () => {
    const res = await request(app).get('/api/v1/store-info');
    expect(res.status).toBe(200);
    expect(res.body.data).toMatchObject({
      hotline: '09600-000000',
      whatsappUrl: 'https://wa.me/8801700000000',
      socialLinks: INFO.socialLinks,
      footerColumns: INFO.footerColumns,
      deliveryHighlights: INFO.deliveryHighlights,
      announcement: { textBn: BAR.textBn, textEn: BAR.textEn },
    });
    expect(res.body.data).not.toHaveProperty('id');
    expect(res.body.data).not.toHaveProperty('updatedAt');
  });

  it('announcement is null when switched off or empty', async () => {
    vi.mocked(prisma.announcementBar.findUnique).mockResolvedValue({
      ...BAR,
      isActive: false,
    });
    expect((await request(app).get('/api/v1/store-info')).body.data.announcement).toBeNull();
    vi.mocked(prisma.announcementBar.findUnique).mockResolvedValue({
      ...BAR,
      textBn: null,
      textEn: null,
    });
    expect((await request(app).get('/api/v1/store-info')).body.data.announcement).toBeNull();
  });

  it('invalid JSON in the database is replaced by [] and logged, never breaking the page', async () => {
    vi.mocked(prisma.storeInfo.findUnique).mockResolvedValue({
      ...INFO,
      socialLinks: [{ platform: 'facebook', url: 'javascript:alert(1)' }],
      footerColumns: 'not an array',
    });
    const res = await request(app).get('/api/v1/store-info');
    expect(res.status).toBe(200);
    expect(res.body.data.socialLinks).toEqual([]);
    expect(res.body.data.footerColumns).toEqual([]);
    expect(res.body.data.deliveryHighlights).toEqual(INFO.deliveryHighlights);
    expect(JSON.stringify(logLines)).toContain('Invalid JSON in store_info');
  });

  it('works on an empty store (fresh server, nothing filled in yet)', async () => {
    vi.mocked(prisma.storeInfo.findUnique).mockResolvedValue({
      id: 1,
      taglineBn: null,
      taglineEn: null,
      hotline: null,
      whatsapp: null,
      email: null,
      addressBn: null,
      addressEn: null,
      socialLinks: null,
      footerColumns: null,
      deliveryHighlights: null,
      updatedAt: new Date(),
    });
    vi.mocked(prisma.announcementBar.findUnique).mockResolvedValue({
      ...BAR,
      textBn: null,
      textEn: null,
    });
    const res = await request(app).get('/api/v1/store-info');
    expect(res.status).toBe(200);
    expect(res.body.data).toMatchObject({
      hotline: null,
      whatsappUrl: null,
      socialLinks: [],
      footerColumns: [],
      announcement: null,
    });
  });
});

describe('whatsappUrl', () => {
  it.each([
    ['01700-000000', 'https://wa.me/8801700000000'],
    ['+880 1700 000000', 'https://wa.me/8801700000000'],
    ['8801700000000', 'https://wa.me/8801700000000'],
    ['123', null],
    [null, null],
  ])('%s → %s', (input, expected) => {
    expect(whatsappUrl(input)).toBe(expected);
  });
});
