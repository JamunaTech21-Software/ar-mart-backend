import type { NextFunction, Request, RequestHandler, Response } from 'express';

import type { AdminUser } from '../../generated/prisma/client.js';
import { forbidden, unauthorized } from '../../lib/http/errors.js';
import { prisma } from '../../lib/prisma.js';
import { readAdminSession } from './admin-session.service.js';
import { type Permission, ROLE_PERMISSIONS } from './permissions.js';

interface SignedInStaff {
  admin: AdminUser;
  sessionId: string;
}

declare module 'express-serve-static-core' {
  interface Request {
    /** Set by requireStaff. */
    staff?: SignedInStaff;
  }
}

/** A staff member's data must never be kept by a browser cache, CDN or proxy. */
export const noStore: RequestHandler = (_req, res, next) => {
  res.set('Cache-Control', 'private, no-store');
  next();
};

/**
 * Signed-in staff only. No login, an expired token, an ended session or a deactivated account →
 * 401; the admin panel then calls POST /admin/auth/refresh once and retries.
 */
export async function requireStaff(req: Request, res: Response, next: NextFunction): Promise<void> {
  res.set('Cache-Control', 'private, no-store');
  const staff = await readAdminSession(prisma, req);
  if (!staff) {
    next(unauthorized());
    return;
  }
  req.staff = staff;
  next();
}

/** Who is signed in (use after requireStaff). */
export function staffOf(req: Request): SignedInStaff {
  if (!req.staff) throw unauthorized();
  return req.staff;
}

/** 403 unless the role may use this area, e.g. `requirePermission('staff')`. After requireStaff. */
export const requirePermission =
  (permission: Permission): RequestHandler =>
  (req, _res, next) => {
    const { admin } = staffOf(req);
    next(ROLE_PERMISSIONS[admin.role].includes(permission) ? undefined : forbidden());
  };
