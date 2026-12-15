import type { PrismaClient } from '../../generated/prisma/client.js';
import { notFound } from '../../lib/http/errors.js';

/**
 * Bangladesh divisions, districts and thanas. They only change with a migration, so they are read
 * once per process and kept in memory: address checks and address names need no extra queries.
 */
export interface Place {
  id: number;
  nameBn: string;
  nameEn: string;
}
export interface DistrictPlace extends Place {
  divisionId: number;
}
export interface ThanaPlace extends Place {
  districtId: number;
  isCityArea: boolean;
}
export interface Locations {
  divisions: Place[];
  districts: DistrictPlace[];
  thanas: ThanaPlace[];
  division: Map<number, Place>;
  district: Map<number, DistrictPlace>;
  thana: Map<number, ThanaPlace>;
}

type Db = Pick<PrismaClient, 'division' | 'district' | 'thana'>;
let cached: Promise<Locations> | null = null;

const byName = <T extends Place>(a: T, b: T) => a.nameEn.localeCompare(b.nameEn);

export function loadLocations(db: Db): Promise<Locations> {
  cached ??= (async () => {
    const [divisions, districts, thanas] = await Promise.all([
      db.division.findMany({ select: { id: true, nameBn: true, nameEn: true } }),
      db.district.findMany({ select: { id: true, divisionId: true, nameBn: true, nameEn: true } }),
      db.thana.findMany({
        select: { id: true, districtId: true, nameBn: true, nameEn: true, isCityArea: true },
      }),
    ]);
    return {
      divisions: [...divisions].sort(byName),
      districts: [...districts].sort(byName),
      // City areas first (a Dhaka customer most likely lives in one), then A–Z.
      thanas: [...thanas].sort(
        (a, b) => Number(b.isCityArea) - Number(a.isCityArea) || byName(a, b),
      ),
      division: new Map(divisions.map((d) => [d.id, d])),
      district: new Map(districts.map((d) => [d.id, d])),
      thana: new Map(thanas.map((t) => [t.id, t])),
    };
  })().catch((error: unknown) => {
    cached = null; // retry on the next request
    throw error;
  });
  return cached;
}

/** Tests only. */
export function clearLocationCache(): void {
  cached = null;
}

const place = ({ id, nameBn, nameEn }: Place): Place => ({ id, nameBn, nameEn });

export function districtsOf(loc: Locations, divisionId: number | undefined): Place[] {
  if (divisionId !== undefined && !loc.division.has(divisionId))
    throw notFound('Division not found');
  return loc.districts
    .filter((d) => divisionId === undefined || d.divisionId === divisionId)
    .map(place);
}

export function thanasOf(loc: Locations, districtId: number) {
  if (!loc.district.has(districtId)) throw notFound('District not found');
  return loc.thanas
    .filter((t) => t.districtId === districtId)
    .map((t) => ({ ...place(t), isCityArea: t.isCityArea }));
}

export const publicDivisions = (loc: Locations): Place[] => loc.divisions.map(place);
