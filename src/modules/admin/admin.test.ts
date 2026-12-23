import express from 'express';
import request from 'supertest';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type * as EnvModule from '../../config/env.js';
import { createApp } from '../../app.js';
import { openApiDocument } from '../../docs/openapi.js';
import { errorHandler } from '../../middleware/error-handler.js';
import { fakeDb, resetFakeDb } from '../../test/fake-auth-db.js';
import { logLines } from '../../test/logger-mock.js';
import { staffCookie } from '../../test/staff-login.js';
import { hashPassword } from '../auth/password.service.js';
import { requirePermission, requireStaff } from './admin.middleware.js';
import { createOwner, hasOwner, OwnerInput } from './create-owner.js';

vi.mock('../../lib/logger.js', () => import('../../test/logger-mock.js'));
vi.mock('../../lib/prisma.js', async () => ({
  prisma: (await import('../../test/fake-auth-db.js')).fakeDb,
}));

/** Most tests here use the SMS code; "email and password only" switches it off, as by default. */
const setting = vi.hoisted(() => ({ adminSmsCode: true }));
vi.mock('../../config/env.js', async (importOriginal) => {
  const actual = await importOriginal<typeof EnvModule>();
  const config = Object.create(actual.config, {
    adminSmsCode: { get: () => setting.adminSmsCode },
  }) as typeof actual.config;
  return { ...actual, config };
});

const app = createApp({ trustProxy: 1, rateLimit: { windowMs: 60_000, max: 10_000 } });
let ipCounter = 0;
let ip = '';
const HOUR = 3_600_000;
const advance = (ms: number) => vi.setSystemTime(new Date(Date.now() + ms));

const browser = () => request.agent(app);
type Agent = ReturnType<typeof browser>;
const post = (a: Agent, path: string, body?: object) =>
  a.post(`/api/v1/admin${path}`).set('X-Forwarded-For', ip).send(body);
const me = (a: Agent) => a.get('/api/v1/admin/me').set('X-Forwarded-For', ip);

const OWNER = { email: 'boss@armart.com', password: 'owner-secret-1' };
const MANAGER = { email: 'manager@armart.com', password: 'manager-secret-1' };
let ownerHash = '';
let managerHash = '';

const lastMessage = (kind: 'sms' | 'email') =>
  ([...logLines].reverse().find((l) => l[kind])?.[kind] ?? {}) as { to?: string; text?: string };
const lastCode = () => /\b(\d{6})\b/.exec(lastMessage('sms').text ?? '')?.[1] ?? '';
const lastToken = () => /token=([\w-]+)/.exec(lastMessage('email').text ?? '')?.[1] ?? '';
const wrongCode = () => (lastCode() === '000000' ? '111111' : '000000');
const cookies = (res: { headers: Record<string, unknown> }) =>
  (res.headers['set-cookie'] as string[] | undefined) ?? [];
const cookie = (res: { headers: Record<string, unknown> }, name: string) =>
  cookies(res).find((c) => c.startsWith(`${name}=`)) ?? '';

async function signIn(who = OWNER, remember = false) {
  const a = browser();
  const step1 = await post(a, '/auth/login', { ...who, remember });
  expect(step1.status).toBe(200);
  const res = await post(a, '/auth/verify', {
    challengeId: step1.body.data.challengeId,
    code: lastCode(),
  });
  expect(res.status).toBe(200);
  return { a, res };
}

beforeEach(async () => {
  setting.adminSmsCode = true;
  resetFakeDb();
  logLines.length = 0;
  ip = `10.5.0.${String(++ipCounter)}`;
  ownerHash ||= await hashPassword(OWNER.password);
  managerHash ||= await hashPassword(MANAGER.password);
  await fakeDb.adminUser.create({
    data: {
      name: 'Boss',
      email: OWNER.email,
      phone: '01712345678',
      role: 'OWNER',
      passwordHash: ownerHash,
    },
  });
  await fakeDb.adminUser.create({
    data: {
      name: 'Manager',
      email: MANAGER.email,
      phone: '01812345679',
      role: 'STORE_MANAGER',
      passwordHash: managerHash,
    },
  });
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-12-19T08:00:00Z'));
});
afterEach(() => {
  vi.useRealTimers();
});

describe('admin sign-in with email and password only (the default)', () => {
  beforeEach(() => {
    setting.adminSmsCode = false;
  });

  it('is the default setting', async () => {
    const { parseConfig } = await vi.importActual<typeof EnvModule>('../../config/env.js');
    expect(parseConfig(process.env).adminSmsCode).toBe(false);
    expect(parseConfig({ ...process.env, ADMIN_SMS_CODE: 'true' }).adminSmsCode).toBe(true);
    expect(() => parseConfig({ ...process.env, ADMIN_SMS_CODE: 'yes' })).toThrow('ADMIN_SMS_CODE');
  });

  it('signs in at once and sends no SMS', async () => {
    const a = browser();
    const res = await post(a, '/auth/login', { ...OWNER, remember: true });
    expect(res.status).toBe(200);
    expect(res.headers['cache-control']).toBe('private, no-store');
    expect(res.body.data).toMatchObject({
      signedIn: true,
      admin: { name: 'Boss', email: OWNER.email, role: 'OWNER' },
    });
    expect(JSON.stringify(res.body)).not.toMatch(/passwordHash|argon2/);
    expect(cookie(res, 'am_admin_access')).toMatch(/Max-Age=2592000.*HttpOnly; SameSite=Strict/);
    expect((await me(a)).body.data.email).toBe(OWNER.email);
    expect(fakeDb.adminUser.rows()[0]?.lastLoginAt).toBeInstanceOf(Date);
    expect(logLines.filter((l) => l.sms)).toHaveLength(0);
    expect(fakeDb.adminLoginCode.rows()).toHaveLength(0);

    const short = await post(browser(), '/auth/login', OWNER);
    expect(cookies(short).join()).not.toMatch(/Max-Age|Expires/);
  });

  it('wrong password and deactivated accounts get no cookies; 10 failed tries → 429', async () => {
    const wrong = await post(browser(), '/auth/login', { ...OWNER, password: 'not-the-one' });
    expect([wrong.status, cookies(wrong)]).toEqual([401, []]);
    await fakeDb.adminUser.update({ where: { email: MANAGER.email }, data: { isActive: false } });
    const blocked = await post(browser(), '/auth/login', MANAGER);
    expect([blocked.status, cookies(blocked)]).toEqual([403, []]);
    for (let i = 0; i < 9; i++)
      await post(browser(), '/auth/login', { ...OWNER, password: 'not-the-one' });
    const limited = await post(browser(), '/auth/login', OWNER);
    expect([limited.status, cookies(limited)]).toEqual([429, []]);
  });
});

describe('admin sign-in with the SMS code (PDF 11)', () => {
  it('password sends a code and signs nobody in; the code signs in', async () => {
    const a = browser();
    const step1 = await post(a, '/auth/login', { ...OWNER, email: ' BOSS@armart.com'.trim() });
    expect(step1.status).toBe(200);
    expect(step1.body.data).toEqual({
      signedIn: false,
      challengeId: expect.stringMatching(/^[0-9a-f-]{36}$/) as string,
      phoneHint: '017•••••678',
      expiresAt: '2026-12-19T08:05:00.000Z',
      resendAt: '2026-12-19T08:01:00.000Z',
    });
    expect(cookies(step1)).toEqual([]);
    expect((await me(a)).status).toBe(401);
    expect(lastMessage('sms').to).toBe('01712345678');

    const { challengeId } = step1.body.data as { challengeId: string };
    const res = await post(a, '/auth/verify', { challengeId, code: lastCode() });
    expect(res.status).toBe(200);
    expect(res.headers['cache-control']).toBe('private, no-store');
    expect(res.body.data).toMatchObject({ name: 'Boss', email: OWNER.email, role: 'OWNER' });
    expect(cookie(res, 'am_admin_access')).toMatch(/Path=\/;.*HttpOnly; SameSite=Strict/);
    expect(cookie(res, 'am_admin_refresh')).toMatch(/Path=\/api\/v1\/admin\/auth;.*HttpOnly/);
    expect((await me(a)).body.data.permissions).toContain('staff');
    expect(fakeDb.adminUser.rows()[0]?.lastLoginAt).toBeInstanceOf(Date);

    const again = await post(browser(), '/auth/verify', { challengeId, code: lastCode() });
    expect(again.body.error.code).toBe('OTP_EXPIRED');
    expect((await post(browser(), '/auth/resend', { challengeId })).body.error.code).toBe(
      'OTP_EXPIRED',
    );
  });

  it('wrong email and wrong password: the same answer; 10 failed tries → 429', async () => {
    const wrong = await post(browser(), '/auth/login', { ...OWNER, password: 'not-the-one' });
    const unknown = await post(browser(), '/auth/login', { ...OWNER, email: 'nobody@armart.com' });
    expect(wrong.status).toBe(401);
    expect(unknown.body).toEqual(wrong.body);
    expect(logLines.filter((l) => l.sms)).toHaveLength(0);
    for (let i = 0; i < 9; i++)
      await post(browser(), '/auth/login', { ...OWNER, password: 'not-the-one' });
    expect((await post(browser(), '/auth/login', OWNER)).status).toBe(429);
  });

  it('5 wrong codes end the code, also when they are sent at the same moment', async () => {
    const { challengeId } = (await post(browser(), '/auth/login', OWNER)).body.data as {
      challengeId: string;
    };
    const first = await post(browser(), '/auth/verify', { challengeId, code: wrongCode() });
    expect(first.body.error).toMatchObject({ code: 'OTP_INVALID', details: { attemptsLeft: 4 } });
    await Promise.all(
      Array.from({ length: 6 }, () =>
        post(browser(), '/auth/verify', { challengeId, code: wrongCode() }),
      ),
    );
    expect(fakeDb.adminLoginCode.rows()[0]?.attempts).toBe(5);
    const right = await post(browser(), '/auth/verify', { challengeId, code: lastCode() });
    expect(right.body.error.code).toBe('OTP_EXPIRED');
  });

  it('a code expires after 5 minutes; resend waits 60 seconds and replaces the old code', async () => {
    const step1 = await post(browser(), '/auth/login', { ...OWNER, remember: true });
    const { challengeId } = step1.body.data as { challengeId: string };
    const old = lastCode();
    const early = await post(browser(), '/auth/resend', { challengeId });
    expect(early.status).toBe(429);
    expect(early.body.error.details).toEqual({ retryAfterSeconds: 60 });
    advance(5 * 60_000);
    const late = await post(browser(), '/auth/verify', { challengeId, code: old });
    expect(late.body.error.code).toBe('OTP_EXPIRED');

    const resent = await post(browser(), '/auth/resend', { challengeId });
    expect(resent.body.data.challengeId).toBe(challengeId);
    if (lastCode() !== old) {
      const res = await post(browser(), '/auth/verify', { challengeId, code: old });
      expect(res.body.error.code).toBe('OTP_INVALID');
    }
    const ok = await post(browser(), '/auth/verify', { challengeId, code: lastCode() });
    expect(ok.status).toBe(200);
    expect(cookie(ok, 'am_admin_access')).toMatch(/Max-Age=2592000/);
  });

  it('resend stops 15 minutes after the password; 10 codes an hour per account', async () => {
    const step1 = await post(browser(), '/auth/login', OWNER);
    advance(16 * 60_000);
    const res = await post(browser(), '/auth/resend', {
      challengeId: step1.body.data.challengeId,
    });
    expect(res.body.error.code).toBe('OTP_EXPIRED');
    for (let i = 0; i < 9; i++)
      expect((await post(browser(), '/auth/login', OWNER)).status).toBe(200);
    expect((await post(browser(), '/auth/login', OWNER)).status).toBe(429);
    expect((await post(browser(), '/auth/login', MANAGER)).status).toBe(200);
  });

  it('a deactivated account cannot sign in, not even with a code already sent', async () => {
    const step1 = await post(browser(), '/auth/login', OWNER);
    await fakeDb.adminUser.update({ where: { email: OWNER.email }, data: { isActive: false } });
    const res = await post(browser(), '/auth/verify', {
      challengeId: step1.body.data.challengeId,
      code: lastCode(),
    });
    expect(res.status).toBe(403);
    const login = await post(browser(), '/auth/login', OWNER);
    expect(login.body.error.code).toBe('ACCOUNT_BLOCKED');
  });
});

describe('admin sessions', () => {
  it('not ticked: cookies end with the browser, 12 hours at most, refreshing does not extend', async () => {
    const { a, res } = await signIn();
    expect(cookies(res).join()).not.toMatch(/Max-Age|Expires/);
    advance(16 * 60_000);
    expect((await me(a)).status).toBe(401);
    expect((await post(a, '/auth/refresh')).body.data.email).toBe(OWNER.email);
    expect((await me(a)).status).toBe(200);
    advance(11.5 * HOUR);
    expect((await post(a, '/auth/refresh')).status).toBe(200);
    advance(HOUR / 2);
    expect((await me(a)).status).toBe(401);
    expect((await post(a, '/auth/refresh')).status).toBe(401);
  });

  it('two tabs refreshing together are fine; a copied old token ends the session', async () => {
    const { a, res } = await signIn(OWNER, true);
    const old = cookie(res, 'am_admin_refresh').split(';')[0] ?? '';
    const refreshOld = () =>
      request(app).post('/api/v1/admin/auth/refresh').set('X-Forwarded-For', ip).set('Cookie', old);
    expect((await post(a, '/auth/refresh')).status).toBe(200);
    const tab2 = await refreshOld();
    expect(tab2.status).toBe(200);
    expect(cookie(tab2, 'am_admin_access')).not.toBe('');
    expect(cookie(tab2, 'am_admin_refresh')).toBe('');
    advance(21_000);
    expect((await refreshOld()).status).toBe(401);
    expect((await me(a)).status).toBe(401);
  });

  it('sign out and deactivation work at once, also for a copied access token', async () => {
    const { a, res } = await signIn();
    const copied = cookie(res, 'am_admin_access').split(';')[0] ?? '';
    const withCopy = () => request(app).get('/api/v1/admin/me').set('Cookie', copied);
    expect((await withCopy()).status).toBe(200);
    expect((await post(a, '/auth/logout')).status).toBe(204);
    expect((await withCopy()).status).toBe(401);

    const second = await signIn();
    await fakeDb.adminUser.update({ where: { email: OWNER.email }, data: { isActive: false } });
    expect((await me(second.a)).status).toBe(401);
    expect((await post(second.a, '/auth/refresh')).status).toBe(401);
  });
});

describe('roles', () => {
  it('a store manager has everything but settings and staff; owner-only routes answer 403', async () => {
    const manager = await staffCookie('STORE_MANAGER');
    const owner = await staffCookie('OWNER');
    const get = (c: string) => request(app).get('/api/v1/admin/me').set('Cookie', c);
    const all = (await get(owner)).body.data.permissions as string[];
    const some = (await get(manager)).body.data.permissions as string[];
    expect(all.filter((p) => !some.includes(p))).toEqual(['settings', 'staff']);

    const small = express();
    small.get('/x', requireStaff, requirePermission('staff'), (_req, res) => res.json({}));
    small.use(errorHandler);
    expect((await request(small).get('/x')).status).toBe(401);
    expect((await request(small).get('/x').set('Cookie', manager)).status).toBe(403);
    expect((await request(small).get('/x').set('Cookie', owner)).status).toBe(200);
  });

  it('every documented admin route refuses visitors and signed-in customers', async () => {
    const customer = browser();
    const registered = await customer
      .post('/api/v1/auth/register')
      .set('X-Forwarded-For', ip)
      .send({
        name: 'Rahima',
        email: 'rahima@example.com',
        password: 'secret-123',
      });
    const isCustomer = await customer.get('/api/v1/me').set('X-Forwarded-For', ip);
    expect(isCustomer.status).toBe(200);
    const routes = Object.entries(openApiDocument().paths ?? {}).flatMap(([path, item]) =>
      (path.startsWith('/api/v1/admin/') && !path.startsWith('/api/v1/admin/auth/')) ||
      path === '/api/v1/uploads/images'
        ? Object.keys(item).map((method) => [method, path.replace(/\{\w+\}/g, '1')] as const)
        : [],
    );
    expect(routes.length).toBeGreaterThanOrEqual(3);
    for (const [method, path] of routes) {
      for (const a of [browser(), customer]) {
        const res = await a[method as 'get' | 'post'](path).set('X-Forwarded-For', ip);
        expect([method, path, res.status]).toEqual([method, path, 401]);
      }
    }
    // Both roles on every route: the owner may use all, a store manager all but the owner's own.
    const manager = await staffCookie('STORE_MANAGER');
    const owner = await staffCookie('OWNER');
    for (const [method, path] of routes) {
      const as = async (c: string) =>
        (await request(app)[method as 'get' | 'post'](path).set('Cookie', c)).status;
      const ownerOnly = /^\/api\/v1\/admin\/(staff|settings|delivery-zones)/.test(path);
      expect([method, path, await as(manager)].includes(403)).toBe(ownerOnly);
      expect([401, 403]).not.toContain(await as(owner));
    }
    // The customer's token under the admin cookie name does not work either.
    const token = /am_access=([^;]+)/.exec(cookie(registered, 'am_access'))?.[1];
    expect(token).toBeTruthy();
    const swapped = await request(app)
      .get('/api/v1/admin/me')
      .set('Cookie', `am_admin_access=${String(token)}`);
    expect(swapped.status).toBe(401);
  });

  it('an admin login does not open customer pages', async () => {
    const { a } = await signIn();
    expect((await a.get('/api/v1/me').set('X-Forwarded-For', ip)).status).toBe(401);
  });
});

describe('admin passwords', () => {
  it('forgot: same answer for everyone; the link works once and ends sessions and open codes', async () => {
    const { a } = await signIn();
    const waiting = await post(browser(), '/auth/login', OWNER);
    const waitingCode = lastCode();
    const unknown = await post(browser(), '/auth/forgot-password', { email: 'x@armart.com' });
    const known = await post(browser(), '/auth/forgot-password', { email: OWNER.email });
    expect(unknown.body).toEqual(known.body);
    expect(logLines.filter((l) => l.email)).toHaveLength(1);
    expect(lastMessage('email').text).toContain('/admin/set-password?token=');
    const token = lastToken();

    const short = await post(browser(), '/auth/set-password', { token, password: 'short-1' });
    expect(short.body.error.code).toBe('VALIDATION_ERROR');
    const set = await post(browser(), '/auth/set-password', { token, password: 'brand-new-pass' });
    expect(set.status).toBe(200);
    expect((await me(a)).status).toBe(401);
    const openCode = await post(browser(), '/auth/verify', {
      challengeId: waiting.body.data.challengeId,
      code: waitingCode,
    });
    expect(openCode.body.error.code).toBe('OTP_EXPIRED');
    const twice = await post(browser(), '/auth/set-password', { token, password: 'again-again-1' });
    expect(twice.body.error.code).toBe('TOKEN_INVALID');
    expect((await post(browser(), '/auth/login', OWNER)).status).toBe(401);
    await signIn({ ...OWNER, password: 'brand-new-pass' });
  });

  it('a link expires after 30 minutes; deactivated accounts get none', async () => {
    await post(browser(), '/auth/forgot-password', { email: OWNER.email });
    advance(30 * 60_000);
    const late = await post(browser(), '/auth/set-password', {
      token: lastToken(),
      password: 'brand-new-pass',
    });
    expect(late.body.error.code).toBe('TOKEN_INVALID');
    logLines.length = 0;
    await fakeDb.adminUser.update({ where: { email: OWNER.email }, data: { isActive: false } });
    await post(browser(), '/auth/forgot-password', { email: OWNER.email });
    expect(logLines.filter((l) => l.email)).toHaveLength(0);
  });

  it('change: needs the current password, keeps this device, signs out the others', async () => {
    const here = await signIn();
    const other = await signIn();
    const change = (currentPassword: string, newPassword: string) =>
      post(here.a, '/me/password', { currentPassword, newPassword });
    const wrong = await change('not-the-one', 'brand-new-pass');
    expect([wrong.status, wrong.body.error.code]).toEqual([400, 'INVALID_CREDENTIALS']);
    expect((await change(OWNER.password, OWNER.password)).body.error.code).toBe('VALIDATION_ERROR');
    expect((await change(OWNER.password, 'brand-new-pass')).status).toBe(200);
    expect((await me(here.a)).status).toBe(200);
    expect((await me(other.a)).status).toBe(401);
  });

  it('never logs passwords', async () => {
    await signIn();
    expect(JSON.stringify(logLines)).not.toContain(OWNER.password);
  });
});

describe('first owner command', () => {
  type Db = Parameters<typeof createOwner>[0];
  const db = fakeDb as unknown as Db;

  it('creates an owner who can sign in, and knows when there is one', async () => {
    expect(await hasOwner(db)).toBe(true);
    fakeDb.adminUser.reset();
    expect(await hasOwner(db)).toBe(false);
    const input = OwnerInput.parse({
      name: 'Samin',
      email: 'First@Armart.com',
      phone: '+880 1712-345678',
      password: 'first-owner-pass',
    });
    await createOwner(db, input);
    expect(await hasOwner(db)).toBe(true);
    const { res } = await signIn({ email: 'first@armart.com', password: 'first-owner-pass' });
    expect(res.body.data.role).toBe('OWNER');
  });
});
