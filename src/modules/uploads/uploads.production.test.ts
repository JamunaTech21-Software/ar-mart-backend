import { rm } from 'node:fs/promises';

import request from 'supertest';
import { afterAll, describe, expect, it, vi } from 'vitest';

import type * as EnvModule from '../../config/env.js';
import { fakeDb } from '../../test/fake-auth-db.js';
import { png } from '../../test/images.js';

vi.mock('../../lib/logger.js', () => import('../../test/logger-mock.js'));
vi.mock('../../lib/prisma.js', async () => ({
  prisma: (await import('../../test/fake-auth-db.js')).fakeDb,
}));
vi.mock('../../config/env.js', async (importOriginal) => {
  const actual = await importOriginal<typeof EnvModule>();
  // Its own folder: uploads.test.ts empties the shared one while it runs.
  const uploads = { ...actual.config.uploads, dir: `${actual.config.uploads.dir}-production` };
  return {
    ...actual,
    config: { ...actual.config, env: 'production', isProduction: true, uploads },
  };
});

const { config } = await import('../../config/env.js');
const { createApp } = await import('../../app.js');
const { staffCookie } = await import('../../test/staff-login.js');
const { hashPassword } = await import('../auth/password.service.js');
const { SAMPLE_STAFF, SAMPLE_STAFF_PASSWORD } = await import('../admin/sample-accounts.js');
const { hasOwner } = await import('../admin/create-owner.js');

afterAll(async () => {
  await rm(config.uploads.dir, { recursive: true, force: true });
});

describe('in production', () => {
  it('images: staff only', async () => {
    const upload = () => request(createApp()).post('/api/v1/uploads/images?folder=products');
    expect((await upload().attach('files', png(), 'p.png')).status).toBe(401);
    const cookie = await staffCookie('STORE_MANAGER');
    const res = await upload().set('Cookie', cookie).attach('files', png(), 'p.png');
    expect(res.status).toBe(201);
  });

  it('the sample staff accounts cannot sign in and do not count as an owner', async () => {
    for (const s of SAMPLE_STAFF) {
      await fakeDb.adminUser.create({
        data: { ...s, passwordHash: await hashPassword(SAMPLE_STAFF_PASSWORD) },
      });
      const res = await request(createApp())
        .post('/api/v1/admin/auth/login')
        .send({ email: s.email, password: SAMPLE_STAFF_PASSWORD });
      expect(res.status).toBe(401);
    }
    expect(await hasOwner(fakeDb as unknown as Parameters<typeof hasOwner>[0])).toBe(false);
  });
});
