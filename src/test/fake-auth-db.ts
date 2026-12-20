/**
 * In-memory stand-in for the Prisma models used by the customer features (sign-in, account,
 * addresses, wishlist, reviews). Supports exactly the query shapes the auth services use, so tests can run
 * whole flows (request code → verify → refresh → logout) without MySQL.
 *   vi.mock('../../lib/prisma.js', async () => ({ prisma: (await import('../../test/fake-auth-db.js')).fakeDb }));
 */
type Row = Record<string, unknown> & { id: number };
type Where = Record<string, unknown>;

function matches(row: Row, where: Where = {}): boolean {
  return Object.entries(where).every(([key, cond]) => {
    const value = row[key];
    if (cond === null) return value === null || value === undefined;
    if (cond instanceof Date) return value instanceof Date && value.getTime() === cond.getTime();
    if (typeof cond === 'object') {
      const c = cond as { gt?: Date; lte?: Date; lt?: number; in?: unknown[]; not?: unknown };
      if (c.lt !== undefined && !(Number(value) < c.lt)) return false;
      if (c.in && !c.in.includes(value)) return false;
      if ('not' in c)
        return c.not === null ? value !== null && value !== undefined : value !== c.not;
      const t = value instanceof Date ? value.getTime() : NaN;
      if (c.gt && !(t > c.gt.getTime())) return false;
      if (c.lte && !(t <= c.lte.getTime())) return false;
      return true;
    }
    return value === cond;
  });
}

type OrderBy = Record<string, 'asc' | 'desc'> | Record<string, 'asc' | 'desc'>[];

function sortRows(rows: Row[], orderBy?: OrderBy): Row[] {
  if (!orderBy) return rows;
  const keys = (Array.isArray(orderBy) ? orderBy : [orderBy]).flatMap((o) => Object.entries(o));
  const v = (r: Row, key: string) => {
    const x = r[key];
    return x instanceof Date ? x.getTime() : Number(x);
  };
  // Ties fall back to id, like auto-increment order.
  return [...rows].sort((a, b) => {
    for (const [key, dir] of keys) {
      const d = v(a, key) - v(b, key);
      if (d !== 0) return dir === 'asc' ? d : -d;
    }
    return a.id - b.id;
  });
}

function model(
  defaults: (data: Record<string, unknown>) => Record<string, unknown>,
  /** Unique fields; an array = a unique combination (e.g. ['productId', 'customerId']). */
  unique: (string | string[])[] = [],
) {
  let rows: Row[] = [];
  let nextId = 1;
  const api = {
    rows: () => rows,
    // Like a real table, ids are never reused (per-customer rate limits stay apart between tests).
    reset: () => {
      rows = [];
    },
    create: ({ data }: { data: Record<string, unknown> }) => {
      for (const key of unique) {
        const keys = Array.isArray(key) ? key : [key];
        const set = keys.every((k) => data[k] !== undefined && data[k] !== null);
        if (set && rows.some((r) => keys.every((k) => r[k] === data[k]))) {
          return Promise.reject(
            Object.assign(new Error(`Unique constraint failed on ${keys.join(', ')}`), {
              code: 'P2002',
            }),
          );
        }
      }
      const now = new Date();
      const row: Row = { id: nextId++, createdAt: now, updatedAt: now, ...defaults(data), ...data };
      rows.push(row);
      return Promise.resolve({ ...row });
    },
    findUnique: ({ where }: { where: Where }) => {
      const row = rows.find((r) => matches(r, where));
      return Promise.resolve(row ? { ...row } : null);
    },
    findUniqueOrThrow: ({ where }: { where: Where }) => {
      const row = rows.find((r) => matches(r, where));
      return row
        ? Promise.resolve(row)
        : Promise.reject(Object.assign(new Error('Not found'), { code: 'P2025' }));
    },
    findFirst: ({ where, orderBy }: { where?: Where; orderBy?: OrderBy }) =>
      Promise.resolve(
        sortRows(
          rows.filter((r) => matches(r, where)),
          orderBy,
        )[0] ?? null,
      ),
    findMany: ({ where, orderBy }: { where?: Where; orderBy?: OrderBy } = {}) =>
      Promise.resolve(
        sortRows(
          rows.filter((r) => matches(r, where)),
          orderBy,
        ).map((r) => ({ ...r })),
      ),
    count: ({ where }: { where?: Where }) =>
      Promise.resolve(rows.filter((r) => matches(r, where)).length),
    update: ({ where, data }: { where: Where; data: Record<string, unknown> }) => {
      const row = rows.find((r) => matches(r, where));
      if (!row) return Promise.reject(Object.assign(new Error('Not found'), { code: 'P2025' }));
      Object.assign(row, data, { updatedAt: new Date() });
      return Promise.resolve({ ...row });
    },
    delete: ({ where }: { where: Where }) => {
      const row = rows.find((r) => matches(r, where));
      if (!row) return Promise.reject(Object.assign(new Error('Not found'), { code: 'P2025' }));
      rows = rows.filter((r) => r !== row);
      return Promise.resolve(row);
    },
    /** Test setup: rows with fixed ids (locations). */
    insert: (data: Row[]) => {
      rows.push(...data);
      nextId = Math.max(nextId, ...data.map((r) => r.id + 1));
    },
    deleteMany: ({ where }: { where?: Where }) => {
      const before = rows.length;
      rows = rows.filter((r) => !matches(r, where));
      return Promise.resolve({ count: before - rows.length });
    },
    updateMany: ({ where, data }: { where: Where; data: Record<string, unknown> }) => {
      const hit = rows.filter((r) => matches(r, where));
      for (const row of hit) {
        for (const [key, v] of Object.entries(data)) {
          const inc = (v as { increment?: number } | null)?.increment;
          row[key] = inc === undefined ? v : Number(row[key]) + inc;
        }
      }
      return Promise.resolve({ count: hit.length });
    },
  };
  return api;
}

const customer = model(
  () => ({
    phone: null,
    phoneVerifiedAt: null,
    email: null,
    passwordHash: null,
    status: 'ACTIVE',
    lastLoginAt: null,
  }),
  ['phone', 'email'],
);
const otpCode = model(() => ({ purpose: 'SIGN_IN', attempts: 0, consumedAt: null, ip: null }));
const refreshToken = model(() => ({ revokedAt: null, userAgent: null, ip: null }), ['tokenHash']);
const passwordResetToken = model(() => ({ usedAt: null }), ['tokenHash']);

const adminUser = model(
  () => ({ passwordHash: null, isActive: true, lastLoginAt: null }),
  ['email'],
);
const adminSession = model(() => ({ previousTokenHash: null, rotatedAt: null, revokedAt: null }));
const adminLoginCode = model(() => ({ attempts: 0, consumedAt: null }));
const adminPasswordToken = model(() => ({ usedAt: null }), ['tokenHash']);

const adminNotification = model(() => ({}), ['eventKey']);

const address = model(() => ({ label: 'HOME', isDefault: false }));
const division = model(() => ({}));
const district = model(() => ({}));
const thana = model(() => ({ isCityArea: false }));
/** Product rows are inserted by the test in ProductSummaryRow shape (select is ignored). */
const productRows = model(() => ({}));
const product = {
  ...productRows,
  /** Counts per category, the only grouping used with this fake (admin categories). */
  groupBy: () => {
    const counts = new Map<unknown, number>();
    for (const r of productRows.rows()) {
      counts.set(r.categoryId, (counts.get(r.categoryId) ?? 0) + 1);
    }
    return Promise.resolve(
      [...counts].map(([categoryId, n]) => ({ categoryId, _count: { _all: n } })),
    );
  },
};
const category = model(
  () => ({ parentId: null, imagePath: null, icon: null, sortOrder: 0, showInMenu: true }),
  ['slug'],
);
const homeSection = model(() => ({ settings: null }));
const heroSlide = model(() => ({ linkUrl: null }));
const wishlistItem = model(() => ({}), [['customerId', 'productId']]);
const review = model(() => ({ status: 'PENDING', body: null }), [['productId', 'customerId']]);
const paymentMethodSetting = model(() => ({}));
const deliveryZone = model(() => ({ isActive: true, isDefault: false, sortOrder: 0 }));
const storeSetting = model(() => ({}));
const storeInfo = model(() => ({}));
const announcementBar = model(() => ({}));
const models = {
  customer,
  adminUser,
  adminSession,
  adminLoginCode,
  adminPasswordToken,
  adminNotification,
  paymentMethodSetting,
  deliveryZone,
  storeSetting,
  storeInfo,
  announcementBar,
  product,
  category,
  homeSection,
  heroSlide,
  wishlistItem,
  review,
  otpCode,
  refreshToken,
  passwordResetToken,
  address,
  division,
  district,
  thana,
};
/** The only raw query used with this fake: the owners who can sign in (admin/staff.service). */
const lockedOwners = () =>
  Promise.resolve(
    adminUser.rows().filter((a) => a.role === 'OWNER' && a.isActive && a.passwordHash),
  );

export const fakeDb = {
  ...models,
  $transaction: <T>(fn: (tx: object) => Promise<T>) => fn({ ...models, $queryRaw: lockedOwners }),
};

export function resetFakeDb(): void {
  for (const m of [
    customer,
    adminUser,
    adminSession,
    adminLoginCode,
    adminPasswordToken,
    adminNotification,
    otpCode,
    refreshToken,
    passwordResetToken,
    address,
    product,
    category,
    homeSection,
    heroSlide,
    storeInfo,
    wishlistItem,
    review,
  ]) {
    m.reset();
  }
}
