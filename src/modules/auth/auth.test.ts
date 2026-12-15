import request from 'supertest';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { createApp } from '../../app.js';
import { parseConfig } from '../../config/env.js';
import { durationMs } from '../../lib/duration.js';
import { normalizePhone } from '../../lib/phone.js';
import { fakeDb, resetFakeDb } from '../../test/fake-auth-db.js';
import { logLines } from '../../test/logger-mock.js';

vi.mock('../../lib/logger.js', () => import('../../test/logger-mock.js'));
vi.mock('../../lib/prisma.js', async () => ({
  prisma: (await import('../../test/fake-auth-db.js')).fakeDb,
}));

// Every test uses its own client IP so the per-IP sign-in limits never carry over.
const app = createApp({ trustProxy: 1 });
let ipCounter = 0;
let ip = '';
const T0 = new Date('2026-12-14T08:00:00Z');
const advance = (ms: number) => vi.setSystemTime(new Date(Date.now() + ms));

/** A browser: keeps cookies between requests. */
const browser = () => request.agent(app);
type Agent = ReturnType<typeof browser>;
const post = (a: Agent, path: string, body?: object) =>
  a.post(`/api/v1${path}`).set('X-Forwarded-For', ip).send(body);
const get = (a: Agent, path: string) => a.get(`/api/v1${path}`).set('X-Forwarded-For', ip);

const lastSms = () => {
  const line = [...logLines].reverse().find((l) => l.sms) as
    { sms: { to: string; text: string } } | undefined;
  return line?.sms;
};
const lastCode = () => /\b(\d{6})\b/.exec(lastSms()?.text ?? '')?.[1] ?? '';
const lastResetToken = () => {
  const line = [...logLines].reverse().find((l) => l.email) as
    { email: { text: string } } | undefined;
  return /token=([\w-]+)/.exec(line?.email.text ?? '')?.[1] ?? '';
};
const cookieHeader = (res: { headers: Record<string, unknown> }) =>
  (res.headers['set-cookie'] as string[] | undefined) ?? [];

beforeEach(() => {
  resetFakeDb();
  logLines.length = 0;
  ip = `10.0.0.${String(++ipCounter)}`;
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(T0);
});
afterEach(() => {
  vi.useRealTimers();
});

describe('helpers', () => {
  it('normalizes Bangladeshi mobile numbers', () => {
    for (const ok of [
      '01712345678',
      '+8801712345678',
      '8801712345678',
      '+880 1712-345678',
      '017 1234 5678',
    ]) {
      expect(normalizePhone(ok)).toBe('01712345678');
    }
    for (const bad of ['0171234567', '01212345678', '+9101712345678', '01712345678x', '']) {
      expect(normalizePhone(bad)).toBeNull();
    }
  });

  it('parses durations', () => {
    expect(durationMs('15m')).toBe(900_000);
    expect(durationMs('30d')).toBe(2_592_000_000);
    expect(() => durationMs('15 minutes')).toThrow();
  });

  it('refuses the mock SMS provider in production unless allowed for a demo', () => {
    const prod = {
      NODE_ENV: 'production',
      DATABASE_URL: 'mysql://a:b@h:3306/d',
      JWT_ACCESS_SECRET: 'a'.repeat(40),
      JWT_REFRESH_SECRET: 'b'.repeat(40),
      CORS_ORIGINS: 'https://armart.com',
      PUBLIC_URL: 'https://api.armart.com',
    };
    expect(() => parseConfig(prod)).toThrow(/SMS_PROVIDER/);
    const demo = parseConfig({ ...prod, ALLOW_MOCK_MESSAGES_IN_PRODUCTION: 'true' });
    expect(demo.mockMessagesAllowed).toBe(true);
    expect(demo.cookies.secure).toBe(true);
    expect(demo.storefrontUrl).toBe('https://armart.com');
  });
});

describe('phone OTP (PDF 08)', () => {
  it('register: code → REGISTRATION_REQUIRED (code kept) → same code with name → signed in with cookies', async () => {
    const a = browser();
    const sent = await post(a, '/auth/otp/request', { phone: '+880 1712-345678' });
    expect(sent.status).toBe(200);
    expect(sent.body.data).toEqual({
      phone: '01712345678',
      expiresInSeconds: 300,
      resendAfterSeconds: 60,
    });
    expect(lastSms()?.to).toBe('01712345678');
    const code = lastCode();
    expect(code).toMatch(/^\d{6}$/);
    expect(fakeDb.otpCode.rows()[0]?.codeHash).not.toContain(code);

    const noName = await post(a, '/auth/otp/verify', { phone: '01712345678', code });
    expect(noName.status).toBe(409);
    expect(noName.body.error.code).toBe('REGISTRATION_REQUIRED');

    const res = await post(a, '/auth/otp/verify', {
      phone: '01712345678',
      code,
      name: '  Rahima Akter ',
    });
    expect(res.status).toBe(200);
    expect(res.body.data).toMatchObject({
      isNewCustomer: true,
      customer: { name: 'Rahima Akter', phone: '01712345678', email: null, hasPassword: false },
    });
    const cookies = cookieHeader(res);
    expect(cookies.find((c) => c.startsWith('am_access='))).toMatch(/HttpOnly/);
    expect(cookies.find((c) => c.startsWith('am_access='))).toMatch(/SameSite=Lax/);
    expect(cookies.find((c) => c.startsWith('am_refresh='))).toMatch(/Path=\/api\/v1\/auth/);

    const me = await get(a, '/me');
    expect(me.status).toBe(200);
    expect(me.body.data.name).toBe('Rahima Akter');
  });

  it('existing customer signs in; a code works once', async () => {
    await fakeDb.customer.create({
      data: { name: 'Rahima', phone: '01712345678', phoneVerifiedAt: T0 },
    });
    const a = browser();
    await post(a, '/auth/otp/request', { phone: '01712345678' });
    const code = lastCode();
    const res = await post(a, '/auth/otp/verify', { phone: '01712345678', code });
    expect(res.body.data).toMatchObject({ isNewCustomer: false, customer: { name: 'Rahima' } });
    const again = await post(browser(), '/auth/otp/verify', { phone: '01712345678', code });
    expect(again.body.error.code).toBe('OTP_EXPIRED');
  });

  it('wrong codes count down; the 5th kills the code', async () => {
    const a = browser();
    await post(a, '/auth/otp/request', { phone: '01812345678' });
    const code = lastCode();
    const wrong = code === '000000' ? '111111' : '000000';
    for (const left of [4, 3, 2, 1]) {
      const res = await post(a, '/auth/otp/verify', { phone: '01812345678', code: wrong });
      expect(res.status).toBe(400);
      expect(res.body.error).toMatchObject({
        code: 'OTP_INVALID',
        details: { attemptsLeft: left },
      });
    }
    const fifth = await post(a, '/auth/otp/verify', { phone: '01812345678', code: wrong });
    expect(fifth.body.error.code).toBe('OTP_EXPIRED');
    const right = await post(a, '/auth/otp/verify', { phone: '01812345678', code, name: 'X Y' });
    expect(right.body.error.code).toBe('OTP_EXPIRED');
  });

  it('resend timer, newest code only, 5 minutes expiry, 5 codes per hour', async () => {
    const a = browser();
    const phone = '01912345678';
    await post(a, '/auth/otp/request', { phone });
    const first = lastCode();
    advance(30_000);
    const tooSoon = await post(a, '/auth/otp/request', { phone });
    expect(tooSoon.status).toBe(429);
    expect(tooSoon.body.error.details).toEqual({ retryAfterSeconds: 30 });

    advance(31_000);
    expect((await post(a, '/auth/otp/request', { phone })).status).toBe(200);
    const second = lastCode();
    if (first !== second) {
      expect(
        (await post(a, '/auth/otp/verify', { phone, code: first, name: 'A B' })).body.error.code,
      ).toBe('OTP_INVALID');
    }
    advance(5 * 60_000 + 1);
    expect(
      (await post(a, '/auth/otp/verify', { phone, code: second, name: 'A B' })).body.error.code,
    ).toBe('OTP_EXPIRED');

    for (let i = 0; i < 3; i++) {
      advance(61_000);
      expect((await post(a, '/auth/otp/request', { phone })).status).toBe(200);
    }
    advance(61_000);
    const sixth = await post(a, '/auth/otp/request', { phone });
    expect(sixth.status).toBe(429);
    expect(sixth.body.error.message).toMatch(/Too many codes/);
  });

  it('blocked customers cannot sign in; bad numbers are rejected', async () => {
    await fakeDb.customer.create({ data: { name: 'B', phone: '01512345678', status: 'BLOCKED' } });
    const a = browser();
    await post(a, '/auth/otp/request', { phone: '01512345678' });
    const res = await post(a, '/auth/otp/verify', { phone: '01512345678', code: lastCode() });
    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe('ACCOUNT_BLOCKED');
    expect((await post(a, '/auth/otp/request', { phone: '12345' })).status).toBe(400);
  });
});

describe('sessions', () => {
  const signIn = async () => {
    const a = browser();
    await post(a, '/auth/register', {
      name: 'Tanvir Hasan',
      email: 'tanvir@example.com',
      password: 'secret-123',
    });
    return a;
  };

  it('no cookie or a forged token → 401', async () => {
    expect((await get(browser(), '/me')).status).toBe(401);
    const forged = await request(app)
      .get('/api/v1/me')
      .set('Cookie', 'am_access=eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxIn0.x');
    expect(forged.status).toBe(401);
  });

  it('access token expires after 15 minutes; refresh brings it back', async () => {
    const a = await signIn();
    advance(16 * 60_000);
    expect((await get(a, '/me')).status).toBe(401);
    const refreshed = await post(a, '/auth/refresh');
    expect(refreshed.status).toBe(200);
    expect(refreshed.body.data.customer.email).toBe('tanvir@example.com');
    expect((await get(a, '/me')).status).toBe(200);
  });

  it('rotation: two tabs at once are fine; an old token used later ends the whole login', async () => {
    const a = await signIn();
    const oldCookie = cookieHeader(await post(a, '/auth/refresh')).find((c) =>
      c.startsWith('am_refresh='),
    );
    expect(oldCookie).toBeDefined();
    const login = fakeDb.refreshToken.rows();
    expect(login).toHaveLength(2);
    const stolen = `am_refresh=${String(/am_refresh=([^;]+)/.exec(String(oldCookie))?.[1])}`;

    const tab2 = await request(app)
      .post('/api/v1/auth/refresh')
      .set('X-Forwarded-For', ip)
      .set('Cookie', stolen);
    // `stolen` is the token issued by the first refresh, still live: rotate it from "another tab"
    expect(tab2.status).toBe(200);
    const sameMoment = await request(app)
      .post('/api/v1/auth/refresh')
      .set('X-Forwarded-For', ip)
      .set('Cookie', stolen);
    expect(sameMoment.status).toBe(200);

    advance(21_000);
    const later = await request(app)
      .post('/api/v1/auth/refresh')
      .set('X-Forwarded-For', ip)
      .set('Cookie', stolen);
    expect(later.status).toBe(401);
    expect(fakeDb.refreshToken.rows().every((r) => r.revokedAt)).toBe(true);
    expect((await post(a, '/auth/refresh')).status).toBe(401);
  });

  it('logout ends the login and clears cookies', async () => {
    const a = await signIn();
    const out = await post(a, '/auth/logout');
    expect(out.status).toBe(204);
    expect(cookieHeader(out).some((c) => c.startsWith('am_access=;'))).toBe(true);
    expect((await get(a, '/me')).status).toBe(401);
    expect((await post(a, '/auth/refresh')).status).toBe(401);
  });

  it('requests from a site not in CORS_ORIGINS are refused', async () => {
    const res = await request(app)
      .post('/api/v1/auth/logout')
      .set('Origin', 'https://evil.example');
    expect(res.status).toBe(403);
  });
});

describe('email and password', () => {
  it('register lower-cases the email; a second account with it → 409', async () => {
    const res = await post(browser(), '/auth/register', {
      name: 'Tanvir',
      email: 'Tanvir@Example.COM',
      password: 'secret-123',
    });
    expect(res.status).toBe(201);
    expect(res.body.data.customer).toMatchObject({
      email: 'tanvir@example.com',
      hasPassword: true,
      phone: null,
    });
    expect(String(fakeDb.customer.rows()[0]?.passwordHash)).toMatch(/^\$argon2id\$/);
    const dup = await post(browser(), '/auth/register', {
      name: 'Other',
      email: 'tanvir@example.com',
      password: 'secret-123',
    });
    expect(dup.status).toBe(409);
    expect(
      (
        await post(browser(), '/auth/register', {
          name: 'Short',
          email: 'a@b.co',
          password: 'short',
        })
      ).status,
    ).toBe(400);
  });

  it('login: same answer for a wrong password and an unknown email; 10 tries per email', async () => {
    await post(browser(), '/auth/register', {
      name: 'Tanvir',
      email: 'tanvir@example.com',
      password: 'secret-123',
    });
    const wrong = await post(browser(), '/auth/login', {
      email: 'tanvir@example.com',
      password: 'nope-nope',
    });
    const unknown = await post(browser(), '/auth/login', {
      email: 'nobody@example.com',
      password: 'nope-nope',
    });
    expect(wrong.status).toBe(401);
    expect(unknown.body.error).toEqual(wrong.body.error);
    const ok = await post(browser(), '/auth/login', {
      email: 'TANVIR@example.com',
      password: 'secret-123',
    });
    expect(ok.status).toBe(200);
    for (let i = 0; i < 8; i++)
      await post(browser(), '/auth/login', { email: 'tanvir@example.com', password: 'nope-nope' });
    expect(
      (
        await post(browser(), '/auth/login', {
          email: 'tanvir@example.com',
          password: 'secret-123',
        })
      ).status,
    ).toBe(429);
  });

  it('forgot and reset: link only for real accounts, single use, 1 hour, signs out everywhere', async () => {
    const a = browser();
    await post(a, '/auth/register', {
      name: 'Tanvir',
      email: 'tanvir@example.com',
      password: 'secret-123',
    });

    const unknown = await post(browser(), '/auth/password/forgot', { email: 'nobody@example.com' });
    const known = await post(browser(), '/auth/password/forgot', { email: 'tanvir@example.com' });
    expect(unknown.body).toEqual(known.body);
    expect(logLines.filter((l) => l.email)).toHaveLength(1);
    const token = lastResetToken();
    expect(token.length).toBeGreaterThan(20);
    expect(JSON.stringify(logLines.find((l) => l.email))).toContain(
      'http://localhost:3000/account/reset-password?token=',
    );

    const reset = await post(browser(), '/auth/password/reset', {
      token,
      password: 'new-secret-456',
    });
    expect(reset.status).toBe(200);
    expect((await post(a, '/auth/refresh')).status).toBe(401);
    expect(
      (
        await post(browser(), '/auth/login', {
          email: 'tanvir@example.com',
          password: 'secret-123',
        })
      ).status,
    ).toBe(401);
    expect(
      (
        await post(browser(), '/auth/login', {
          email: 'tanvir@example.com',
          password: 'new-secret-456',
        })
      ).status,
    ).toBe(200);
    expect(
      (await post(browser(), '/auth/password/reset', { token, password: 'again-789xx' })).body.error
        .code,
    ).toBe('TOKEN_INVALID');

    await post(browser(), '/auth/password/forgot', { email: 'tanvir@example.com' });
    advance(61 * 60_000);
    expect(
      (
        await post(browser(), '/auth/password/reset', {
          token: lastResetToken(),
          password: 'late-12345',
        })
      ).body.error.code,
    ).toBe('TOKEN_INVALID');
  });

  it('never writes passwords to the log', async () => {
    await post(browser(), '/auth/register', {
      name: 'Tanvir',
      email: 'tanvir@example.com',
      password: 'secret-123',
    });
    await post(browser(), '/auth/login', { email: 'tanvir@example.com', password: 'secret-123' });
    expect(JSON.stringify(logLines)).not.toContain('secret-123');
  });
});
