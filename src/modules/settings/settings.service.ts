import type { z } from 'zod';

import type { PaymentMethod, PrismaClient } from '../../generated/prisma/client.js';
import {
  badRequest,
  conflict,
  type FieldIssue,
  notFound,
  validationError,
} from '../../lib/http/errors.js';
import { logger } from '../../lib/logger.js';
import { toPoisha, toTaka } from '../../lib/money.js';
import { SocialLinksSchema } from '../content/content.schemas.js';
import { loadLocations } from '../locations/locations.service.js';
import { cardGateway } from '../payments/card-gateway.js';
import {
  type AdminZoneSchema,
  type CreateZoneBody,
  type DeliveryPaymentsBody,
  type DeliveryPaymentsSchema,
  MAX_ZONES,
  type StoreDetailsBody,
  type StoreDetailsSchema,
  type UpdateZoneBody,
  type ZoneInput,
  type ZoneSavedSchema,
} from './settings.schemas.js';

/** Owner settings (PDF 21). Checkout, cart, footer and invoices read these rows on every request. */
type Db = PrismaClient;

/** Same place saved by someone else (P2002), or a write conflict left over (P2034). */
const isClash = (e: unknown) => {
  const code = (e as { code?: unknown } | null)?.code;
  return code === 'P2002' || code === 'P2034';
};

// ── Delivery zones ───────────────────────────────────────────────────────────

const ZONE_SELECT = {
  id: true,
  nameBn: true,
  nameEn: true,
  coversBn: true,
  coversEn: true,
  charge: true,
  etaBn: true,
  etaEn: true,
  etaDays: true,
  isActive: true,
  isDefault: true,
  areas: { select: { districtId: true, thanaId: true } },
} as const;
type ZoneRow = NonNullable<Awaited<ReturnType<Db['deliveryZone']['findFirst']>>> & {
  areas: { districtId: number | null; thanaId: number | null }[];
};

async function toZone(db: Db, z: ZoneRow): Promise<z.infer<typeof AdminZoneSchema>> {
  const loc = await loadLocations(db);
  const place = (p: { id: number; nameBn: string; nameEn: string }) => ({
    id: p.id,
    nameBn: p.nameBn,
    nameEn: p.nameEn,
  });
  const byName = (a: { nameEn: string }, b: { nameEn: string }) => a.nameEn.localeCompare(b.nameEn);
  return {
    id: z.id,
    nameBn: z.nameBn,
    nameEn: z.nameEn,
    coversBn: z.coversBn,
    coversEn: z.coversEn,
    charge: toTaka(z.charge),
    etaBn: z.etaBn,
    etaEn: z.etaEn,
    etaDays: z.etaDays,
    isActive: z.isActive,
    isDefault: z.isDefault,
    districts: z.areas
      .flatMap((a) => (a.districtId === null ? [] : [loc.district.get(a.districtId)]))
      .flatMap((d) => (d ? [place(d)] : []))
      .sort(byName),
    thanas: z.areas
      .flatMap((a) => (a.thanaId === null ? [] : [loc.thana.get(a.thanaId)]))
      .flatMap((t) => (t ? [{ ...place(t), districtId: t.districtId }] : []))
      .sort(byName),
  };
}

/** GET /admin/delivery-zones — in checkout order. */
export async function listZones(db: Db) {
  const zones = await db.deliveryZone.findMany({
    orderBy: [{ sortOrder: 'asc' }, { id: 'asc' }],
    select: ZONE_SELECT,
  });
  return Promise.all(zones.map((z) => toZone(db, z as ZoneRow)));
}

async function checkPlaces(db: Db, z: Pick<ZoneInput, 'districtIds' | 'thanaIds'>) {
  const loc = await loadLocations(db);
  const found: FieldIssue[] = [];
  z.districtIds.forEach((id, i) => {
    if (!loc.district.has(id))
      found.push({
        location: 'body',
        path: `districtIds.${String(i)}`,
        message: 'Unknown district',
      });
  });
  z.thanaIds.forEach((id, i) => {
    if (!loc.thana.has(id))
      found.push({ location: 'body', path: `thanaIds.${String(i)}`, message: 'Unknown thana' });
  });
  if (found.length) throw validationError(found);
}

const zoneData = (z: Omit<ZoneInput, 'districtIds' | 'thanaIds'>) => ({
  nameBn: z.nameBn,
  nameEn: z.nameEn,
  coversBn: z.coversBn,
  coversEn: z.coversEn,
  charge: toPoisha(z.charge),
  etaBn: z.etaBn,
  etaEn: z.etaEn,
  etaDays: z.etaDays,
  isActive: z.isActive,
});

/**
 * Saves the zone and, when places are sent, makes them exactly the zone's places: places listed
 * in another zone move here (reported in `moved`). One transaction; a place saved by someone else
 * at the same moment gives 409.
 */
async function saveZone(
  db: Db,
  staffId: number,
  id: number | null,
  fields: { [K in keyof ZoneInput]?: ZoneInput[K] | undefined },
  create: ZoneInput | null,
) {
  const places =
    fields.districtIds !== undefined || fields.thanaIds !== undefined
      ? { districtIds: fields.districtIds, thanaIds: fields.thanaIds }
      : null;
  try {
    const { zoneId, moved } = await db.$transaction(async (tx) => {
      // Zone saves move places between zones: one at a time, so two saves never deadlock.
      await tx.$queryRaw`SELECT id FROM store_settings WHERE id = 1 FOR UPDATE`;
      let zoneId: number;
      if (id === null) {
        if (!create) throw notFound('Zone not found');
        if ((await tx.deliveryZone.count()) >= MAX_ZONES)
          throw conflict(
            `At most ${String(MAX_ZONES)} zones. Switch one off and change it instead`,
          );
        const last = await tx.deliveryZone.aggregate({ _max: { sortOrder: true } });
        zoneId = (
          await tx.deliveryZone.create({
            data: { ...zoneData(create), sortOrder: (last._max.sortOrder ?? 0) + 1 },
            select: { id: true },
          })
        ).id;
      } else {
        zoneId = id;
        const data = Object.fromEntries(
          Object.entries(fields).filter(
            ([k, v]) => v !== undefined && k !== 'districtIds' && k !== 'thanaIds',
          ),
        ) as Partial<Omit<ZoneInput, 'districtIds' | 'thanaIds'>>;
        if (Object.keys(data).length) {
          await tx.deliveryZone.update({
            where: { id: zoneId },
            data: {
              ...data,
              ...(data.charge !== undefined ? { charge: toPoisha(data.charge) } : {}),
            },
          });
        }
      }
      const moved: z.infer<typeof ZoneSavedSchema>['moved'] = [];
      if (places) {
        for (const kind of ['district', 'thana'] as const) {
          const ids = kind === 'district' ? places.districtIds : places.thanaIds;
          if (ids === undefined) continue;
          const key = kind === 'district' ? 'districtId' : 'thanaId';
          const elsewhere = await tx.deliveryZoneArea.findMany({
            where: { [key]: { in: ids }, zoneId: { not: zoneId } },
            select: { zoneId: true, districtId: true, thanaId: true },
          });
          for (const a of elsewhere)
            moved.push({
              kind,
              id: (kind === 'district' ? a.districtId : a.thanaId) ?? 0,
              fromZoneId: a.zoneId,
            });
          // This zone's places of this kind become exactly `ids`; ones in other zones move here.
          await tx.deliveryZoneArea.deleteMany({
            where: {
              OR: [
                { zoneId, [key]: { not: null, notIn: ids } },
                { [key]: { in: ids }, zoneId: { not: zoneId } },
              ],
            },
          });
          const have = new Set(
            (
              await tx.deliveryZoneArea.findMany({
                where: { zoneId, [key]: { in: ids } },
                select: { [key]: true },
              })
            ).map((a) => (a as Record<string, number>)[key]),
          );
          const add = ids.filter((x) => !have.has(x));
          if (add.length)
            await tx.deliveryZoneArea.createMany({ data: add.map((x) => ({ zoneId, [key]: x })) });
        }
      }
      return { zoneId, moved };
    });
    logger.info(
      { zoneId, moved: moved.length, byStaffId: staffId },
      id === null ? 'Delivery zone added' : 'Delivery zone changed',
    );
    const z = await db.deliveryZone.findUniqueOrThrow({
      where: { id: zoneId },
      select: ZONE_SELECT,
    });
    return { ...(await toZone(db, z as ZoneRow)), moved };
  } catch (e) {
    if (isClash(e))
      throw conflict('Someone changed the zones at this moment. Load them again and save');
    throw e;
  }
}

/** POST /admin/delivery-zones ("Add zone"). */
export async function createZone(db: Db, staffId: number, body: z.output<typeof CreateZoneBody>) {
  await checkPlaces(db, body);
  return saveZone(db, staffId, null, body, body);
}

/** PATCH /admin/delivery-zones/:id (the pencil). Only what is sent changes. */
export async function updateZone(
  db: Db,
  staffId: number,
  id: number,
  body: z.output<typeof UpdateZoneBody>,
) {
  const saved = await db.deliveryZone.findUnique({ where: { id }, select: { isDefault: true } });
  if (!saved) throw notFound('Zone not found');
  if (saved.isDefault && body.isActive === false) {
    throw validationError([
      {
        location: 'body',
        path: 'isActive',
        message: 'This zone takes every place not in another zone, so it stays on',
      },
    ]);
  }
  await checkPlaces(db, { districtIds: body.districtIds ?? [], thanaIds: body.thanaIds ?? [] });
  return saveZone(db, staffId, id, body, null);
}

// ── Free delivery, minimum order, payment methods ────────────────────────────

/** Whether this server can take the method; bKash and Nagad come in Phase 10. */
function readiness(method: PaymentMethod): { ready: boolean; notReadyReason: string | null } {
  if (method === 'COD') return { ready: true, notReadyReason: null };
  if (method === 'CARD') {
    return cardGateway() === null
      ? { ready: false, notReadyReason: 'The card gateway keys are not set on the server' }
      : { ready: true, notReadyReason: null };
  }
  return { ready: false, notReadyReason: 'Not built yet (Phase 10)' };
}

/** GET /admin/settings/delivery-payments */
export async function getDeliveryPayments(db: Db): Promise<z.infer<typeof DeliveryPaymentsSchema>> {
  const [s, methods] = await Promise.all([
    db.storeSetting.findUnique({ where: { id: 1 } }),
    db.paymentMethodSetting.findMany({ orderBy: [{ sortOrder: 'asc' }, { method: 'asc' }] }),
  ]);
  return {
    freeDeliveryOver: s?.freeDeliveryOver == null ? null : toTaka(s.freeDeliveryOver),
    minimumOrder: toTaka(s?.minimumOrder ?? 0),
    unpaidOrderMinutes: s?.unpaidOrderMinutes ?? 30,
    methods: methods.map((m) => ({
      method: m.method,
      isEnabled: m.isEnabled,
      nameBn: m.nameBn,
      nameEn: m.nameEn,
      descriptionBn: m.descriptionBn,
      descriptionEn: m.descriptionEn,
      ...readiness(m.method),
    })),
  };
}

/**
 * PUT /admin/settings/delivery-payments ("Save changes"). A method can only be switched on when
 * the server can take it; one that is on already may stay on (the shop hides it until ready). At
 * least one method customers can use stays on.
 */
export async function saveDeliveryPayments(
  db: Db,
  staffId: number,
  body: z.output<typeof DeliveryPaymentsBody>,
) {
  const saved = new Map(
    (await db.paymentMethodSetting.findMany({ select: { method: true, isEnabled: true } })).map(
      (m) => [m.method, m.isEnabled],
    ),
  );
  const found: FieldIssue[] = [];
  body.methods.forEach((m, i) => {
    const r = readiness(m.method);
    if (m.isEnabled && !r.ready && saved.get(m.method) !== true) {
      found.push({
        location: 'body',
        path: `methods.${String(i)}.isEnabled`,
        message: r.notReadyReason ?? 'Not ready',
      });
    }
  });
  if (found.length) throw validationError(found);
  if (!body.methods.some((m) => m.isEnabled && readiness(m.method).ready)) {
    throw badRequest('Keep at least one payment method on that customers can use');
  }
  await db.$transaction([
    db.storeSetting.upsert({
      where: { id: 1 },
      create: {
        id: 1,
        freeDeliveryOver: body.freeDeliveryOver === null ? null : toPoisha(body.freeDeliveryOver),
        minimumOrder: toPoisha(body.minimumOrder),
        unpaidOrderMinutes: body.unpaidOrderMinutes,
      },
      update: {
        freeDeliveryOver: body.freeDeliveryOver === null ? null : toPoisha(body.freeDeliveryOver),
        minimumOrder: toPoisha(body.minimumOrder),
        unpaidOrderMinutes: body.unpaidOrderMinutes,
      },
    }),
    // Methods in a fixed order, so two saves at the same moment wait instead of deadlocking.
    ...[...body.methods]
      .map((m) => ({ ...m, sortOrder: body.methods.indexOf(m) + 1 }))
      .sort((a, b) => a.method.localeCompare(b.method))
      .map(({ method, ...m }) =>
        db.paymentMethodSetting.upsert({ where: { method }, create: { method, ...m }, update: m }),
      ),
  ]);
  logger.info({ byStaffId: staffId }, 'Delivery and payment settings changed');
  return getDeliveryPayments(db);
}

// ── Store details ────────────────────────────────────────────────────────────

/** GET /admin/settings/store */
export async function getStoreDetails(db: Db): Promise<z.infer<typeof StoreDetailsSchema>> {
  const s = await db.storeInfo.findUnique({ where: { id: 1 } });
  const links = SocialLinksSchema.safeParse(s?.socialLinks ?? []);
  return {
    taglineBn: s?.taglineBn ?? null,
    taglineEn: s?.taglineEn ?? null,
    hotline: s?.hotline ?? null,
    whatsapp: s?.whatsapp ?? null,
    email: s?.email ?? null,
    addressBn: s?.addressBn ?? null,
    addressEn: s?.addressEn ?? null,
    socialLinks: links.success ? links.data : [],
  };
}

/** PUT /admin/settings/store — header, footer, contact page, invoices and SMS read it. */
export async function saveStoreDetails(
  db: Db,
  staffId: number,
  body: z.output<typeof StoreDetailsBody>,
) {
  await db.storeInfo.upsert({ where: { id: 1 }, create: { id: 1, ...body }, update: body });
  logger.info({ byStaffId: staffId }, 'Store details changed');
  return getStoreDetails(db);
}
