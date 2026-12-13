import request from 'supertest';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { createApp } from '../app.js';
import { apiRouter } from '../routes.js';
import { logLines } from '../test/logger-mock.js';

vi.mock('../lib/logger.js', () => import('../test/logger-mock.js'));

apiRouter.get('/__sec/ping', (_req, res) => {
  res.json({ success: true, data: 'pong' });
});

const ALLOWED = 'http://localhost:3000';
const INTERNAL_KEY = 'internal-key-0123456789abcdef0123456789';

describe('CORS', () => {
  const app = createApp();

  it('allows a listed origin and allows cookies', async () => {
    const res = await request(app).get('/api/v1/__sec/ping').set('Origin', ALLOWED);
    expect(res.status).toBe(200);
    expect(res.headers['access-control-allow-origin']).toBe(ALLOWED);
    expect(res.headers['access-control-allow-credentials']).toBe('true');
  });

  it('rejects an origin that is not listed with 403 FORBIDDEN', async () => {
    const res = await request(app).get('/api/v1/__sec/ping').set('Origin', 'https://evil.example');
    expect(res.status).toBe(403);
    expect(res.body).toEqual({
      success: false,
      error: { code: 'FORBIDDEN', message: 'Origin https://evil.example is not allowed' },
    });
    expect(res.headers['access-control-allow-origin']).toBeUndefined();
  });

  it('rejects a preflight from an origin that is not listed', async () => {
    const res = await request(app)
      .options('/api/v1/__sec/ping')
      .set('Origin', 'https://evil.example')
      .set('Access-Control-Request-Method', 'POST');
    expect(res.status).toBe(403);
  });

  it('answers a preflight from a listed origin', async () => {
    const res = await request(app)
      .options('/api/v1/__sec/ping')
      .set('Origin', ALLOWED)
      .set('Access-Control-Request-Method', 'POST')
      .set('Access-Control-Request-Headers', 'Content-Type');
    expect(res.status).toBe(204);
    expect(res.headers['access-control-allow-origin']).toBe(ALLOWED);
    expect(res.headers['access-control-allow-methods']).toContain('POST');
  });

  it('allows requests without an Origin header (server-to-server, SSR, curl)', async () => {
    const res = await request(app).get('/api/v1/__sec/ping');
    expect(res.status).toBe(200);
  });
});

describe('security headers', () => {
  it('sets helmet headers and lets other origins load images', async () => {
    const res = await request(createApp()).get('/');
    expect(res.headers['x-content-type-options']).toBe('nosniff');
    expect(res.headers['x-frame-options']).toBe('SAMEORIGIN');
    expect(res.headers['cross-origin-resource-policy']).toBe('cross-origin');
    expect(res.headers['x-powered-by']).toBeUndefined();
    expect(res.headers['content-security-policy']).toContain("default-src 'self'");
    expect(res.headers['content-security-policy']).not.toContain('upgrade-insecure-requests');
  });
});

describe('rate limiting', () => {
  it('returns 429 TOO_MANY_REQUESTS after the limit, with RateLimit headers', async () => {
    const app = createApp({ rateLimit: { windowMs: 60_000, max: 2 } });
    await request(app).get('/api/v1/__sec/ping').expect(200);
    const second = await request(app).get('/api/v1/__sec/ping').expect(200);
    expect(second.headers.ratelimit).toBeDefined();
    const third = await request(app).get('/api/v1/__sec/ping');
    expect(third.status).toBe(429);
    expect(third.body.error.code).toBe('TOO_MANY_REQUESTS');
    expect(third.headers['retry-after']).toBeDefined();
  });

  it('does not limit requests carrying the internal key (Next.js SSR)', async () => {
    const app = createApp({ rateLimit: { windowMs: 60_000, max: 1, internalKey: INTERNAL_KEY } });
    for (let i = 0; i < 3; i++) {
      await request(app).get('/api/v1/__sec/ping').set('X-Internal-Key', INTERNAL_KEY).expect(200);
    }
  });

  it('a wrong internal key is limited like everyone else', async () => {
    const app = createApp({ rateLimit: { windowMs: 60_000, max: 1, internalKey: INTERNAL_KEY } });
    await request(app).get('/api/v1/__sec/ping').set('X-Internal-Key', 'wrong').expect(200);
    await request(app).get('/api/v1/__sec/ping').set('X-Internal-Key', 'wrong').expect(429);
  });

  it('does not limit the root route (outside /api)', async () => {
    const app = createApp({ rateLimit: { windowMs: 60_000, max: 1 } });
    for (let i = 0; i < 3; i++) await request(app).get('/').expect(200);
  });
});

describe('behind a reverse proxy (TRUST_PROXY)', () => {
  beforeEach(() => {
    logLines.length = 0;
  });

  it('logs the client IP from X-Forwarded-For when TRUST_PROXY=1', async () => {
    await request(createApp({ trustProxy: 1 }))
      .get('/api/v1/__sec/ping')
      .set('X-Forwarded-For', '103.4.5.6');
    expect(logLines.at(-1)).toMatchObject({ req: { ip: '103.4.5.6' } });
  });

  it('ignores X-Forwarded-For when TRUST_PROXY=0 (cannot be spoofed locally)', async () => {
    await request(createApp({ trustProxy: 0 }))
      .get('/api/v1/__sec/ping')
      .set('X-Forwarded-For', '103.4.5.6');
    expect(logLines.at(-1)).not.toMatchObject({ req: { ip: '103.4.5.6' } });
  });

  it('rate-limits each client IP separately behind the proxy', async () => {
    const app = createApp({ trustProxy: 1, rateLimit: { windowMs: 60_000, max: 1 } });
    await request(app).get('/api/v1/__sec/ping').set('X-Forwarded-For', '103.4.5.6').expect(200);
    await request(app).get('/api/v1/__sec/ping').set('X-Forwarded-For', '103.4.5.6').expect(429);
    await request(app).get('/api/v1/__sec/ping').set('X-Forwarded-For', '103.9.9.9').expect(200);
  });
});

describe('request logging', () => {
  beforeEach(() => {
    logLines.length = 0;
  });

  it('generates a request id, returns it, and logs the request', async () => {
    const res = await request(createApp()).get('/api/v1/__sec/ping');
    const id = String(res.headers['x-request-id']);
    expect(id).toMatch(/^[0-9a-f-]{36}$/);
    const line = logLines.find((l) => (l.req as { id?: string } | undefined)?.id === id);
    expect(line).toMatchObject({ msg: 'request completed', res: { statusCode: 200 } });
  });

  it('keeps a valid incoming X-Request-Id', async () => {
    const res = await request(createApp())
      .get('/api/v1/__sec/ping')
      .set('X-Request-Id', 'proxy-abc-12345');
    expect(res.headers['x-request-id']).toBe('proxy-abc-12345');
  });

  it('replaces an invalid incoming X-Request-Id', async () => {
    const res = await request(createApp())
      .get('/api/v1/__sec/ping')
      .set('X-Request-Id', 'bad id with spaces');
    expect(res.headers['x-request-id']).not.toBe('bad id with spaces');
  });

  it('logs 4xx as warn', async () => {
    await request(createApp()).get('/api/v1/missing');
    expect(
      logLines.some((l) => l.level === 40 && (l.res as { statusCode: number }).statusCode === 404),
    ).toBe(true);
  });

  it('does not log health-check requests to /', async () => {
    await request(createApp()).get('/');
    expect(logLines).toHaveLength(0);
  });

  it('never logs cookies, authorization or the internal key', async () => {
    await request(createApp())
      .get('/api/v1/__sec/ping')
      .set('Cookie', 'session=secret-cookie')
      .set('Authorization', 'Bearer secret-token')
      .set('X-Internal-Key', INTERNAL_KEY);
    const text = JSON.stringify(logLines);
    expect(text).not.toContain('secret-cookie');
    expect(text).not.toContain('secret-token');
    expect(text).not.toContain(INTERNAL_KEY);
  });
});
