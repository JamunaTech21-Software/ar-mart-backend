import express from 'express';
import request from 'supertest';

import { startAdminSession } from '../modules/admin/admin-session.service.js';
import { fakeDb } from './fake-auth-db.js';

type Db = Parameters<typeof startAdminSession>[0];

/**
 * Adds a staff member to the fake database and signs them in without the two steps. Returns the
 * Cookie header for requests. Needs the fakeDb mock of lib/prisma.js.
 */
export async function staffCookie(role: 'OWNER' | 'STORE_MANAGER' = 'OWNER'): Promise<string> {
  const admin = await fakeDb.adminUser.create({
    data: {
      name: 'Test Staff',
      email: `${role.toLowerCase()}-${String(Math.random())}@example.com`,
      phone: '01700000009',
      role,
    },
  });
  const app = express();
  app.get('/', async (req, res) => {
    await startAdminSession(fakeDb as unknown as Db, req, res, admin.id, true);
    res.end();
  });
  const res = await request(app).get('/');
  return (res.headers['set-cookie'] as unknown as string[]).map((c) => c.split(';')[0]).join('; ');
}
