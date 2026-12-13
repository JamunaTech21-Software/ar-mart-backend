import request from 'supertest';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { createApp } from '../../app.js';
import { prisma } from '../../lib/prisma.js';
import { logLines } from '../../test/logger-mock.js';
import { checkDatabase } from './health.service.js';

vi.mock('../../lib/logger.js', () => import('../../test/logger-mock.js'));
vi.mock('../../lib/prisma.js', () => ({ prisma: { $queryRaw: vi.fn() } }));

// eslint-disable-next-line @typescript-eslint/unbound-method -- a vi.fn() mock, not a real method
const queryRaw = vi.mocked(prisma.$queryRaw);
const app = createApp();

describe('GET /api/v1/health', () => {
  beforeEach(() => {
    queryRaw.mockReset();
    logLines.length = 0;
  });

  it('200 with API and database status when MySQL answers', async () => {
    queryRaw.mockResolvedValue([{ 1: 1 }] as never);
    const res = await request(app).get('/api/v1/health');
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({
      success: true,
      data: {
        status: 'ok',
        version: '0.1.0',
        env: 'test',
        database: { status: 'up', latencyMs: expect.any(Number) },
      },
    });
    expect(res.body.data.uptimeSeconds).toBeGreaterThanOrEqual(0);
    expect(new Date(res.body.data.time).toString()).not.toBe('Invalid Date');
  });

  it('503 SERVICE_UNAVAILABLE when MySQL fails; the reason is logged, not returned', async () => {
    queryRaw.mockRejectedValue(new Error('connect ECONNREFUSED 10.0.0.5:3306'));
    const res = await request(app).get('/api/v1/health');
    expect(res.status).toBe(503);
    expect(res.body).toEqual({
      success: false,
      error: {
        code: 'SERVICE_UNAVAILABLE',
        message: 'Database is not available',
        details: { database: { status: 'down' } },
      },
    });
    expect(JSON.stringify(res.body)).not.toContain('ECONNREFUSED');
    expect(JSON.stringify(logLines)).toContain('ECONNREFUSED');
  });
});

describe('checkDatabase', () => {
  it('reports down when the database hangs longer than the timeout', async () => {
    const hanging = { $queryRaw: vi.fn(() => new Promise(() => undefined)) };
    const started = Date.now();
    const result = await checkDatabase(hanging as never, 50);
    expect(result).toEqual({ status: 'down', reason: 'timed out after 50 ms' });
    expect(Date.now() - started).toBeLessThan(1000);
  });
});
