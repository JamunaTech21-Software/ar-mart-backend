import request from 'supertest';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { createApp } from '../../app.js';
import { fakeDb, resetFakeDb } from '../../test/fake-auth-db.js';
import { clearLocationCache } from '../locations/locations.service.js';

vi.mock('../../lib/logger.js', () => import('../../test/logger-mock.js'));
vi.mock('../../lib/prisma.js', async () => ({
  prisma: (await import('../../test/fake-auth-db.js')).fakeDb,
}));

const app = createApp({ trustProxy: 1 });
let n = 0;
let ip = '';
const T0 = new Date('2026-12-14T08:00:00Z');

// Dhaka division (6) → Dhaka district (47) → Dhanmondi (1003, city), Savar (1); Chattogram (1) → Cumilla (1)
const DHAKA = { divisionId: 6, districtId: 47 };
beforeAll(() => {
  fakeDb.division.insert([
    { id: 6, nameBn: 'ঢাকা', nameEn: 'Dhaka' },
    { id: 1, nameBn: 'চট্টগ্রাম', nameEn: 'Chattogram' },
  ]);
  fakeDb.district.insert([
    { id: 47, divisionId: 6, nameBn: 'ঢাকা', nameEn: 'Dhaka' },
    { id: 1, divisionId: 1, nameBn: 'কুমিল্লা', nameEn: 'Cumilla' },
  ]);
  fakeDb.thana.insert([
    { id: 1, districtId: 47, nameBn: 'সাভার', nameEn: 'Savar', isCityArea: false },
    { id: 1003, districtId: 47, nameBn: 'ধানমন্ডি', nameEn: 'Dhanmondi', isCityArea: true },
    { id: 2, districtId: 1, nameBn: 'দেবিদ্বার', nameEn: 'Debidwar', isCityArea: false },
  ]);
  clearLocationCache();
});
beforeEach(() => {
  resetFakeDb();
  ip = `10.1.0.${String(++n)}`;
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(T0);
});
afterEach(() => {
  vi.useRealTimers();
});

type Agent = ReturnType<typeof request.agent>;
const call = (a: Agent, method: 'get' | 'post' | 'patch' | 'delete', path: string, body?: object) =>
  a[method](`/api/v1${path}`).set('X-Forwarded-For', ip).send(body);

async function signedIn(email = 'rahima@example.com'): Promise<Agent> {
  const a = request.agent(app);
  const res = await call(a, 'post', '/auth/register', {
    name: 'Rahima Akter',
    email,
    password: 'armart-demo-123',
  });
  expect(res.status).toBe(201);
  return a;
}
const home = (over: object = {}) => ({
  recipientName: 'Rahima Akter',
  phone: '+880 1712-345678',
  ...DHAKA,
  thanaId: 1003,
  addressLine: 'House 12, Road 5',
  ...over,
});
const tick = () => vi.setSystemTime(new Date(Date.now() + 1000));

describe('locations', () => {
  it('divisions A–Z; districts of a division; thanas with city areas first; cacheable', async () => {
    const div = await request(app).get('/api/v1/locations/divisions');
    expect(div.body.data.map((d: { nameEn: string }) => d.nameEn)).toEqual(['Chattogram', 'Dhaka']);
    expect(div.headers['cache-control']).toBe('public, max-age=86400');
    const dis = await request(app).get('/api/v1/locations/districts?division=6');
    expect(dis.body.data).toEqual([{ id: 47, nameBn: 'ঢাকা', nameEn: 'Dhaka' }]);
    expect((await request(app).get('/api/v1/locations/districts')).body.data).toHaveLength(2);
    const th = await request(app).get('/api/v1/locations/thanas?district=47');
    expect(th.body.data).toEqual([
      { id: 1003, nameBn: 'ধানমন্ডি', nameEn: 'Dhanmondi', isCityArea: true },
      { id: 1, nameBn: 'সাভার', nameEn: 'Savar', isCityArea: false },
    ]);
  });

  it('unknown parent → 404; missing district → 400', async () => {
    expect((await request(app).get('/api/v1/locations/districts?division=99')).status).toBe(404);
    expect((await request(app).get('/api/v1/locations/thanas?district=99')).status).toBe(404);
    expect((await request(app).get('/api/v1/locations/thanas')).status).toBe(400);
  });
});

describe('profile (PATCH /me, POST /me/password)', () => {
  it('guests get 401', async () => {
    for (const [m, p] of [
      ['get', '/me'],
      ['patch', '/me'],
      ['post', '/me/password'],
      ['get', '/me/addresses'],
    ] as const) {
      expect((await call(request.agent(app), m, p, {})).status).toBe(401);
    }
  });

  it('changes name and email; email of another account → 409; email cannot be removed without a phone', async () => {
    await signedIn('other@example.com');
    const a = await signedIn();
    const res = await call(a, 'patch', '/me', {
      name: 'Rahima A.',
      email: 'Rahima.New@Example.com',
    });
    expect(res.status).toBe(200);
    expect(res.body.data).toMatchObject({ name: 'Rahima A.', email: 'rahima.new@example.com' });
    expect((await call(a, 'patch', '/me', { email: 'other@example.com' })).status).toBe(409);
    expect((await call(a, 'patch', '/me', { email: null })).status).toBe(400);
    expect((await call(a, 'patch', '/me', {})).status).toBe(400);
  });

  it('password change needs the current one, keeps this device signed in, signs out the others', async () => {
    const a = await signedIn();
    const other = request.agent(app);
    await call(other, 'post', '/auth/login', {
      email: 'rahima@example.com',
      password: 'armart-demo-123',
    });

    const wrong = await call(a, 'post', '/me/password', {
      currentPassword: 'nope',
      newPassword: 'armart-new-456',
    });
    expect(wrong.status).toBe(400);
    expect(wrong.body.error.code).toBe('INVALID_CREDENTIALS');
    expect((await call(a, 'post', '/me/password', { newPassword: 'armart-new-456' })).status).toBe(
      400,
    );

    const ok = await call(a, 'post', '/me/password', {
      currentPassword: 'armart-demo-123',
      newPassword: 'armart-new-456',
    });
    expect(ok.status).toBe(200);
    expect((await call(a, 'post', '/auth/refresh')).status).toBe(200);
    expect((await call(other, 'post', '/auth/refresh')).status).toBe(401);
    const login = await call(request.agent(app), 'post', '/auth/login', {
      email: 'rahima@example.com',
      password: 'armart-new-456',
    });
    expect(login.status).toBe(200);
  });

  it('a phone-only account must add an email before setting a password', async () => {
    const c = await fakeDb.customer.create({ data: { name: 'Phone Only', phone: '01912345678' } });
    const a = request.agent(app);
    // sign in by OTP
    await call(a, 'post', '/auth/otp/request', { phone: '01912345678' });
    const { logLines } = await import('../../test/logger-mock.js');
    const sms = [...logLines].reverse().find((l) => l.sms) as { sms: { text: string } };
    const code = /(\d{6})/.exec(sms.sms.text)?.[1];
    expect((await call(a, 'post', '/auth/otp/verify', { phone: '01912345678', code })).status).toBe(
      200,
    );

    expect((await call(a, 'post', '/me/password', { newPassword: 'first-pass-1' })).status).toBe(
      400,
    );
    await call(a, 'patch', '/me', { email: 'phone@example.com' });
    const set = await call(a, 'post', '/me/password', { newPassword: 'first-pass-1' });
    expect(set.status).toBe(200);
    expect(set.body.data).toMatchObject({ id: c.id, hasPassword: true });
  });
});

describe('address book (PDF 09)', () => {
  it('first address is the default; names come with it; phone normalized', async () => {
    const a = await signedIn();
    const res = await call(a, 'post', '/me/addresses', home());
    expect(res.status).toBe(201);
    expect(res.body.data).toMatchObject({
      label: 'HOME',
      phone: '01712345678',
      isDefault: true,
      division: { id: 6, nameEn: 'Dhaka' },
      district: { id: 47, nameBn: 'ঢাকা' },
      thana: { id: 1003, nameEn: 'Dhanmondi', isCityArea: true },
      addressLine: 'House 12, Road 5',
    });
  });

  it('division → district → thana must belong together', async () => {
    const a = await signedIn();
    const bad = await call(a, 'post', '/me/addresses', home({ thanaId: 2 }));
    expect(bad.status).toBe(400);
    expect(bad.body.error.details).toEqual([
      { location: 'body', path: 'thanaId', message: 'This thana is not in the chosen district' },
    ]);
    const bad2 = await call(a, 'post', '/me/addresses', home({ divisionId: 1 }));
    expect(bad2.body.error.details[0].path).toBe('districtId');
    expect(
      (await call(a, 'post', '/me/addresses', home({ thanaId: 9999 }))).body.error.details[0]
        .message,
    ).toBe('Choose a thana');
  });

  it('moving the default, editing, list order, deleting the default', async () => {
    const a = await signedIn();
    const h = (await call(a, 'post', '/me/addresses', home())).body.data;
    tick();
    const o = (
      await call(
        a,
        'post',
        '/me/addresses',
        home({ label: 'OFFICE', addressLine: 'Level 7, Karwan Bazar', thanaId: 1 }),
      )
    ).body.data;
    expect(o.isDefault).toBe(false);
    tick();
    const x = (await call(a, 'post', '/me/addresses', home({ label: 'OTHER', isDefault: true })))
      .body.data;
    const ids = async (): Promise<[number, boolean][]> => {
      const rows = (await call(a, 'get', '/me/addresses')).body.data as {
        id: number;
        isDefault: boolean;
      }[];
      return rows.map((r) => [r.id, r.isDefault]);
    };
    expect(await ids()).toEqual([
      [x.id, true],
      [o.id, false],
      [h.id, false],
    ]);

    expect(
      (await call(a, 'post', `/me/addresses/${String(h.id)}/default`)).body.data.isDefault,
    ).toBe(true);
    expect((await ids())[0]).toEqual([h.id, true]);

    const edited = await call(a, 'patch', `/me/addresses/${String(o.id)}`, {
      addressLine: 'Level 8, Karwan Bazar',
      isDefault: true,
    });
    expect(edited.body.data).toMatchObject({
      addressLine: 'Level 8, Karwan Bazar',
      isDefault: true,
    });
    expect((await call(a, 'patch', `/me/addresses/${String(o.id)}`, { thanaId: 2 })).status).toBe(
      400,
    );
    expect(
      (await call(a, 'patch', `/me/addresses/${String(o.id)}`, { isDefault: false })).status,
    ).toBe(400);

    expect((await call(a, 'delete', `/me/addresses/${String(o.id)}`)).status).toBe(204);
    expect(await ids()).toEqual([
      [x.id, true],
      [h.id, false],
    ]);
  });

  it("other customers' addresses are invisible (404); at most 10", async () => {
    const owner = await signedIn();
    const mine = (await call(owner, 'post', '/me/addresses', home())).body.data;
    const other = await signedIn('other@example.com');
    expect((await call(other, 'get', '/me/addresses')).body.data).toEqual([]);
    expect(
      (
        await call(other, 'patch', `/me/addresses/${String(mine.id)}`, {
          addressLine: 'Hacked road 1',
        })
      ).status,
    ).toBe(404);
    expect((await call(other, 'delete', `/me/addresses/${String(mine.id)}`)).status).toBe(404);
    expect((await call(other, 'post', `/me/addresses/${String(mine.id)}/default`)).status).toBe(
      404,
    );

    for (let i = 1; i < 10; i++)
      expect((await call(owner, 'post', '/me/addresses', home())).status).toBe(201);
    const eleventh = await call(owner, 'post', '/me/addresses', home());
    expect(eleventh.status).toBe(409);
  });
});
