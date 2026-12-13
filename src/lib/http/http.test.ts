import request from 'supertest';
import { describe, expect, it, vi } from 'vitest';
import { z } from 'zod';

import { createApp } from '../../app.js';
import { logLines } from '../../test/logger-mock.js';
import { Prisma } from '../../generated/prisma/client.js';
import { apiRouter } from '../../routes.js';
import { conflict, notFound } from './errors.js';
import { paginationMeta, sendCreated, sendOk } from './response.js';
import { parseRequest } from './validate.js';

vi.mock('../../lib/logger.js', () => import('../../test/logger-mock.js'));

// Test-only routes on the real API router (this process only).
apiRouter.get('/__test/ok', (_req, res) => {
  sendOk(res, [{ id: 1 }], paginationMeta(2, 10, 35));
});
apiRouter.post('/__test/created', (_req, res) => {
  sendCreated(res, { id: 7 });
});
apiRouter.get('/__test/app-error', async () => {
  await Promise.resolve();
  throw notFound('Product not found');
});
apiRouter.get('/__test/conflict', () => {
  throw conflict('Phone already registered', { field: 'phone' });
});
apiRouter.get('/__test/crash', async () => {
  await Promise.resolve();
  throw new Error('database password is hunter2');
});
apiRouter.get('/__test/prisma-unique', () => {
  throw new Prisma.PrismaClientKnownRequestError('Unique constraint failed', {
    code: 'P2002',
    clientVersion: '7.10.1',
  });
});
apiRouter.get('/__test/prisma-missing', () => {
  throw new Prisma.PrismaClientKnownRequestError('Record not found', {
    code: 'P2025',
    clientVersion: '7.10.1',
  });
});
apiRouter.get('/__test/zod', () => {
  z.object({ qty: z.number() }).parse({ qty: 'x' });
});
apiRouter.post('/__test/validate/:id', (req, res) => {
  const { params, query, body } = parseRequest(req, {
    params: z.object({ id: z.coerce.number().int().positive() }),
    query: z.object({ page: z.coerce.number().int().min(1).default(1) }),
    body: z.object({ name: z.string().min(2), qty: z.number().int().min(1) }),
  });
  sendOk(res, { id: params.id, page: query.page, name: body.name, qty: body.qty });
});

const app = createApp();

function expectFailureShape(body: unknown, code: string): void {
  expect(body).toMatchObject({ success: false, error: { code, message: expect.any(String) } });
  expect(Object.keys(body as object).sort()).toEqual(['error', 'success']);
}

describe('success responses', () => {
  it('GET / returns { success, data }', async () => {
    const res = await request(app).get('/');
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ success: true, data: { name: 'AR Mart API', version: '0.1.0' } });
  });

  it('includes pagination meta when given', async () => {
    const res = await request(app).get('/api/v1/__test/ok');
    expect(res.body).toEqual({
      success: true,
      data: [{ id: 1 }],
      meta: { page: 2, limit: 10, total: 35, totalPages: 4 },
    });
  });

  it('sendCreated answers 201', async () => {
    const res = await request(app).post('/api/v1/__test/created');
    expect(res.status).toBe(201);
    expect(res.body).toEqual({ success: true, data: { id: 7 } });
  });
});

describe('error responses', () => {
  it('unknown route -> 404 NOT_FOUND', async () => {
    const res = await request(app).get('/api/v1/nope');
    expect(res.status).toBe(404);
    expectFailureShape(res.body, 'NOT_FOUND');
    expect(res.body.error.message).toBe('Route GET /api/v1/nope not found');
  });

  it('AppError thrown from an async handler keeps its status, code and message', async () => {
    const res = await request(app).get('/api/v1/__test/app-error');
    expect(res.status).toBe(404);
    expect(res.body).toEqual({
      success: false,
      error: { code: 'NOT_FOUND', message: 'Product not found' },
    });
  });

  it('AppError details are passed through', async () => {
    const res = await request(app).get('/api/v1/__test/conflict');
    expect(res.status).toBe(409);
    expect(res.body.error).toEqual({
      code: 'CONFLICT',
      message: 'Phone already registered',
      details: { field: 'phone' },
    });
  });

  it('unexpected error -> 500 with a generic message, logged with request id, no internals leaked', async () => {
    const res = await request(app).get('/api/v1/__test/crash');
    expect(res.status).toBe(500);
    expectFailureShape(res.body, 'INTERNAL_ERROR');
    expect(JSON.stringify(res.body)).not.toContain('hunter2');
    const requestId = res.headers['x-request-id'];
    const line = logLines.find((l) => l.msg === 'Unhandled error');
    expect(line).toBeDefined();
    expect(JSON.stringify(line)).toContain('database password is hunter2');
    expect((line as { req?: { id?: string } }).req?.id ?? (line as { reqId?: string }).reqId).toBe(
      requestId,
    );
  });

  it('invalid JSON body -> 400 INVALID_JSON', async () => {
    const res = await request(app)
      .post('/api/v1/__test/created')
      .set('Content-Type', 'application/json')
      .send('{"name": ');
    expect(res.status).toBe(400);
    expectFailureShape(res.body, 'INVALID_JSON');
  });

  it('body over 1 MB -> 413 PAYLOAD_TOO_LARGE', async () => {
    const res = await request(app)
      .post('/api/v1/__test/created')
      .set('Content-Type', 'application/json')
      .send(JSON.stringify({ big: 'x'.repeat(1_100_000) }));
    expect(res.status).toBe(413);
    expectFailureShape(res.body, 'PAYLOAD_TOO_LARGE');
  });

  it('Prisma unique violation (P2002) -> 409 CONFLICT', async () => {
    const res = await request(app).get('/api/v1/__test/prisma-unique');
    expect(res.status).toBe(409);
    expectFailureShape(res.body, 'CONFLICT');
  });

  it('Prisma record not found (P2025) -> 404 NOT_FOUND', async () => {
    const res = await request(app).get('/api/v1/__test/prisma-missing');
    expect(res.status).toBe(404);
    expectFailureShape(res.body, 'NOT_FOUND');
  });

  it('uncaught ZodError -> 400 VALIDATION_ERROR', async () => {
    const res = await request(app).get('/api/v1/__test/zod');
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('VALIDATION_ERROR');
    expect(res.body.error.details[0]).toMatchObject({ path: 'qty' });
  });
});

describe('parseRequest', () => {
  it('returns parsed, typed values (coercion and defaults applied)', async () => {
    const res = await request(app)
      .post('/api/v1/__test/validate/42')
      .send({ name: 'Rahima', qty: 2 });
    expect(res.status).toBe(200);
    expect(res.body.data).toEqual({ id: 42, page: 1, name: 'Rahima', qty: 2 });
  });

  it('collects problems from params, query and body into one 400', async () => {
    const res = await request(app).post('/api/v1/__test/validate/abc?page=0').send({ name: 'R' });
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('VALIDATION_ERROR');
    expect(res.body.error.message).toBe('Some fields are invalid');
    const details = res.body.error.details as { location: string; path: string }[];
    expect(details.map((d) => `${d.location}:${d.path}`).sort()).toEqual([
      'body:name',
      'body:qty',
      'params:id',
      'query:page',
    ]);
  });

  it('a missing body is validated as {} (field errors, not a crash)', async () => {
    const res = await request(app).post('/api/v1/__test/validate/1');
    expect(res.status).toBe(400);
    expect(res.body.error.details).toHaveLength(2);
  });
});
