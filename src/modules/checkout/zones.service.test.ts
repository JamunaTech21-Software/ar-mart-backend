import { describe, expect, it } from 'vitest';

import type { Locations } from '../locations/locations.service.js';
import { zoneForThana } from './zones.service.js';

const zone = (id: number, o: { isDefault?: boolean; isActive?: boolean } = {}) => ({
  id,
  nameEn: `Zone ${String(id)}`,
  isDefault: o.isDefault ?? false,
  isActive: o.isActive ?? true,
});
const INSIDE = zone(1);
const SUBURBS = zone(2);
const OUTSIDE = zone(3, { isDefault: true });

// Thanas: 1003 Dhanmondi (district 47, own area → Inside), 1 Savar (47, own area → Suburbs),
// 320 Gazipur Sadar (district 41 → Suburbs), 2 Debidwar (district 1, none → default)
const thanas = new Map([
  [1003, { id: 1003, districtId: 47 }],
  [1, { id: 1, districtId: 47 }],
  [320, { id: 320, districtId: 41 }],
  [2, { id: 2, districtId: 1 }],
]);
const loc = { thana: thanas } as unknown as Locations;
const AREAS = [
  { thanaId: 1003, districtId: null, zone: INSIDE },
  { thanaId: 1, districtId: null, zone: SUBURBS },
  { thanaId: null, districtId: 41, zone: SUBURBS },
];

function db(areas = AREAS, zones = [INSIDE, SUBURBS, OUTSIDE]) {
  return {
    deliveryZoneArea: {
      findMany: ({ where }: { where: { OR: [{ thanaId: number }, { districtId: number }] } }) =>
        Promise.resolve(
          areas.filter(
            (a) => a.thanaId === where.OR[0].thanaId || a.districtId === where.OR[1].districtId,
          ),
        ),
    },
    deliveryZone: {
      findFirst: () => Promise.resolve(zones.find((z) => z.isDefault && z.isActive) ?? null),
    },
  } as never;
}

describe('zoneForThana', () => {
  it('thana area, then district area, then the default zone', async () => {
    expect((await zoneForThana(db(), loc, 1003)).id).toBe(1);
    expect((await zoneForThana(db(), loc, 1)).id).toBe(2);
    expect((await zoneForThana(db(), loc, 320)).id).toBe(2);
    expect((await zoneForThana(db(), loc, 2)).id).toBe(3);
  });

  it('an inactive zone falls back; unknown thana → 404; no default → 503', async () => {
    const off = AREAS.map((a) =>
      a.zone === INSIDE ? { ...a, zone: { ...INSIDE, isActive: false } } : a,
    );
    expect((await zoneForThana(db(off), loc, 1003)).id).toBe(3);
    await expect(zoneForThana(db(), loc, 9999)).rejects.toMatchObject({ status: 404 });
    await expect(zoneForThana(db(AREAS, [INSIDE]), loc, 2)).rejects.toMatchObject({ status: 503 });
  });
});
