import type { AdminRole } from '../../generated/prisma/client.js';

/** Areas of the admin panel. The frontend shows a menu item only if its name is in `permissions`. */
export const PERMISSIONS = [
  'dashboard',
  'reports',
  'orders',
  'customers',
  'coupons',
  'products',
  'categories',
  'inventory',
  'banners',
  'content',
  'settings',
  'staff',
] as const;
export type Permission = (typeof PERMISSIONS)[number];

const OWNER_ONLY: readonly Permission[] = ['settings', 'staff'];

/** Two fixed roles (plan.md Phase 5): the owner may do everything, a store manager the daily work. */
export const ROLE_PERMISSIONS: Record<AdminRole, readonly Permission[]> = {
  OWNER: PERMISSIONS,
  STORE_MANAGER: PERMISSIONS.filter((p) => !OWNER_ONLY.includes(p)),
};
