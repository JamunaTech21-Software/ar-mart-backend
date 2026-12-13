import request from 'supertest';
import { describe, expect, it, vi } from 'vitest';

import type * as EnvModule from '../../config/env.js';
import { png } from '../../test/images.js';

vi.mock('../../lib/logger.js', () => import('../../test/logger-mock.js'));
vi.mock('../../config/env.js', async (importOriginal) => {
  const actual = await importOriginal<typeof EnvModule>();
  return { ...actual, config: { ...actual.config, env: 'production', isProduction: true } };
});

const { createApp } = await import('../../app.js');

describe('uploads in production (before admin sign-in exists)', () => {
  it('are refused with 403 FORBIDDEN', async () => {
    const res = await request(createApp())
      .post('/api/v1/uploads/images?folder=products')
      .attach('files', png(), 'p.png');
    expect(res.status).toBe(403);
    expect(res.body.error).toEqual({
      code: 'FORBIDDEN',
      message: 'Uploads require an admin account',
    });
  });
});
