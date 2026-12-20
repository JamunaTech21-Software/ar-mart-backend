import request from 'supertest';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { createApp } from '../../app.js';
import { fakeDb, resetFakeDb } from '../../test/fake-auth-db.js';
import { logLines } from '../../test/logger-mock.js';
import { staffCookie } from '../../test/staff-login.js';

vi.mock('../../lib/logger.js', () => import('../../test/logger-mock.js'));
vi.mock('../../lib/prisma.js', async () => ({
  prisma: (await import('../../test/fake-auth-db.js')).fakeDb,
}));

const app = createApp();
let owner = '';
let ownerId = 0;
const call = (method: 'get' | 'post' | 'patch', path: string, body?: object, cookie = owner) =>
  request(app)[method](`/api/v1/admin${path}`).set('Cookie', cookie).send(body);
const NEW = {
  name: 'Karim Uddin',
  email: 'Karim@Armart.com',
  phone: '+880 1811-111111',
  role: 'STORE_MANAGER',
};
const add = async (data: object = {}) =>
  (await call('post', '/staff', { ...NEW, ...data })).body.data as {
    staff: { id: number };
    passwordLink: { url: string; expiresAt: string };
  };
const setPassword = (url: string, password = 'karims-password') =>
  request(app)
    .post('/api/v1/admin/auth/set-password')
    .send({ token: url.split('token=')[1], password });

beforeEach(async () => {
  resetFakeDb();
  logLines.length = 0;
  owner = await staffCookie('OWNER');
  const me = fakeDb.adminUser.rows()[0];
  ownerId = Number(me?.id);
  await fakeDb.adminUser.update({ where: { id: ownerId }, data: { passwordHash: 'x' } });
});

describe('staff accounts', () => {
  it('a new person sets a password with the link, then can sign in', async () => {
    const res = await call('post', '/staff', NEW);
    expect(res.status).toBe(201);
    expect(res.body.data.staff).toMatchObject({
      email: 'karim@armart.com',
      phone: '01811111111',
      role: 'STORE_MANAGER',
      isActive: true,
      hasPassword: false,
      isYou: false,
      lastLoginAt: null,
    });
    const { url } = res.body.data.passwordLink as { url: string };
    expect(url).toMatch(/\/admin\/set-password\?token=[\w-]{20,}$/);
    expect(JSON.stringify(logLines)).not.toContain(url.split('token=')[1]);
    const login = () =>
      request(app)
        .post('/api/v1/admin/auth/login')
        .send({ email: 'karim@armart.com', password: 'karims-password' });
    expect((await login()).status).toBe(401);
    expect((await setPassword(url)).status).toBe(200);
    expect((await setPassword(url)).status).toBe(400);
    expect((await login()).status).toBe(200);

    const list = (await call('get', '/staff')).body.data as Record<string, unknown>[];
    expect(list.map((s) => [s.isYou, s.hasPassword])).toEqual([
      [true, true],
      [false, true],
    ]);
    expect(JSON.stringify(list)).not.toMatch(/passwordHash|argon2/);
  });

  it('an email is used once; bad input → 400; unknown id → 404', async () => {
    await add();
    expect((await call('post', '/staff', NEW)).status).toBe(409);
    expect((await call('post', '/staff', { ...NEW, role: 'ADMIN' })).status).toBe(400);
    expect((await call('patch', `/staff/${String(ownerId)}`, {})).status).toBe(400);
    expect((await call('patch', '/staff/9999', { name: 'Nobody' })).status).toBe(404);
    expect((await call('post', '/staff/9999/password-link')).status).toBe(404);
  });

  it('deactivating signs out at once and ends links; activating allows a new link', async () => {
    const { staff, passwordLink } = await add();
    const id = String(staff.id);
    expect((await call('patch', `/staff/${id}`, { isActive: false })).body.data.isActive).toBe(
      false,
    );
    expect((await setPassword(passwordLink.url)).status).toBe(400);
    expect((await call('post', `/staff/${id}/password-link`)).status).toBe(409);
    await call('patch', `/staff/${id}`, { isActive: true });
    expect((await setPassword(passwordLink.url)).status).toBe(400);
    const first = (await call('post', `/staff/${id}/password-link`)).body.data as { url: string };
    const second = (await call('post', `/staff/${id}/password-link`)).body.data as { url: string };
    expect((await setPassword(first.url)).status).toBe(400);
    expect((await setPassword(second.url)).status).toBe(200);

    const manager = await staffCookie('STORE_MANAGER');
    const managerId = String(fakeDb.adminUser.rows().at(-1)?.id);
    expect((await call('get', '/me', undefined, manager)).status).toBe(200);
    await call('patch', `/staff/${managerId}`, { isActive: false });
    expect((await call('get', '/me', undefined, manager)).status).toBe(401);
  });

  it('the only owner who can sign in stays; an invited owner does not count yet', async () => {
    const me = `/staff/${String(ownerId)}`;
    const { passwordLink } = await add({ role: 'OWNER' });
    for (const change of [{ isActive: false }, { role: 'STORE_MANAGER' }]) {
      const res = await call('patch', me, change);
      expect([res.status, res.body.error.code]).toEqual([409, 'CONFLICT']);
    }
    expect((await call('patch', me, { name: 'New Name' })).body.data.name).toBe('New Name');
    await setPassword(passwordLink.url);
    expect((await call('patch', me, { role: 'STORE_MANAGER' })).status).toBe(200);
    expect((await call('get', '/staff')).status).toBe(403); // at once
  });

  it('a new phone number ends codes sent to the old one', async () => {
    const { staff } = await add();
    await fakeDb.adminLoginCode.create({ data: { adminId: staff.id, challengeId: 'c' } });
    await call('patch', `/staff/${String(staff.id)}`, { name: 'Karim' });
    expect(fakeDb.adminLoginCode.rows()[0]?.consumedAt).toBeNull();
    await call('patch', `/staff/${String(staff.id)}`, { phone: '01911111111' });
    expect(fakeDb.adminLoginCode.rows()[0]?.consumedAt).toBeInstanceOf(Date);
  });
});
