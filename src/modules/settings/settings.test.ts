import request from 'supertest';
import { describe, expect, it, vi } from 'vitest';

import { createApp } from '../../app.js';
import { staffCookie } from '../../test/staff-login.js';
import {
  CreateZoneBody,
  DeliveryPaymentsBody,
  StoreDetailsBody,
  UpdateZoneBody,
} from './settings.schemas.js';

vi.mock('../../lib/logger.js', () => import('../../test/logger-mock.js'));
vi.mock('../../lib/prisma.js', async () => ({
  prisma: (await import('../../test/fake-auth-db.js')).fakeDb,
}));

const zone = {
  nameBn: 'চট্টগ্রাম শহর',
  nameEn: 'Chattogram city',
  coversBn: 'চট্টগ্রাম সিটি',
  coversEn: 'Chattogram city corporation',
  charge: 80,
  etaBn: '১–২ দিন',
  etaEn: '1–2 days',
  etaDays: 2,
};

describe('zones', () => {
  it('defaults; charge in Taka with at most 2 decimals', () => {
    expect(CreateZoneBody.parse(zone)).toMatchObject({
      isActive: true,
      districtIds: [],
      thanaIds: [],
    });
    expect(CreateZoneBody.safeParse({ ...zone, charge: 60.5 }).success).toBe(true);
    for (const charge of [-1, 60.123, 5001])
      expect([charge, CreateZoneBody.safeParse({ ...zone, charge }).success]).toEqual([
        charge,
        false,
      ]);
  });

  it('a place once; a change needs a field', () => {
    expect(CreateZoneBody.safeParse({ ...zone, districtIds: [15, 15] }).success).toBe(false);
    expect(UpdateZoneBody.safeParse({}).success).toBe(false);
    expect(UpdateZoneBody.parse({ thanaIds: [] })).toEqual({ thanaIds: [] });
  });
});

describe('delivery and payments', () => {
  const methods = ['COD', 'BKASH', 'NAGAD', 'CARD'].map((method) => ({
    method,
    isEnabled: method === 'COD',
    nameBn: 'x',
    nameEn: 'x',
    descriptionBn: 'x',
    descriptionEn: 'x',
  }));
  const body = { freeDeliveryOver: 1000, minimumOrder: 200, unpaidOrderMinutes: 30, methods };

  it('all four methods once; never-free is null', () => {
    expect(DeliveryPaymentsBody.parse({ ...body, freeDeliveryOver: null }).freeDeliveryOver).toBe(
      null,
    );
    expect(DeliveryPaymentsBody.safeParse({ ...body, methods: methods.slice(1) }).success).toBe(
      false,
    );
    expect(
      DeliveryPaymentsBody.safeParse({ ...body, methods: [...methods.slice(1), methods[1]] })
        .success,
    ).toBe(false);
    expect(DeliveryPaymentsBody.safeParse({ ...body, unpaidOrderMinutes: 5 }).success).toBe(false);
  });
});

describe('store details', () => {
  const store = {
    taglineBn: null,
    taglineEn: 'Pure spices',
    hotline: '09600-000000',
    whatsapp: '+880 1712-345678',
    email: 'help@armart.example',
    addressBn: '',
    addressEn: 'Dhaka',
    socialLinks: [{ platform: 'facebook', url: 'https://facebook.com/armart' }],
  };

  it('WhatsApp saved as 01…; empty is null; hotline short codes', () => {
    expect(StoreDetailsBody.parse(store)).toMatchObject({
      whatsapp: '01712345678',
      addressBn: null,
    });
    expect(StoreDetailsBody.parse({ ...store, hotline: '16247' }).hotline).toBe('16247');
    for (const bad of [
      { whatsapp: '0961234' },
      { hotline: 'call us' },
      { email: 'nope' },
      { socialLinks: [{ platform: 'facebook', url: 'http://facebook.com/armart' }] },
      { socialLinks: [store.socialLinks[0], store.socialLinks[0]] },
    ]) {
      expect([bad, StoreDetailsBody.safeParse({ ...store, ...bad }).success]).toEqual([bad, false]);
    }
  });
});

describe('routes', () => {
  const app = createApp({ rateLimit: { windowMs: 60_000, max: 10_000 } });

  it('owner only: visitors 401, store manager 403', async () => {
    const manager = await staffCookie('STORE_MANAGER');
    for (const [m, p] of [
      ['get', '/api/v1/admin/delivery-zones'],
      ['patch', '/api/v1/admin/delivery-zones/1'],
      ['put', '/api/v1/admin/settings/delivery-payments'],
      ['get', '/api/v1/admin/settings/store'],
    ] as const) {
      expect([p, (await request(app)[m](p).send({})).status]).toEqual([p, 401]);
      expect([p, (await request(app)[m](p).set('Cookie', manager).send({})).status]).toEqual([
        p,
        403,
      ]);
    }
    const owner = await staffCookie('OWNER');
    const bad = await request(app)
      .put('/api/v1/admin/settings/store')
      .set('Cookie', owner)
      .send({});
    expect(bad.status).toBe(400);
  });
});
