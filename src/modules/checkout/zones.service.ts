import type { DeliveryZone, PrismaClient } from '../../generated/prisma/client.js';
import { AppError, ErrorCode, notFound } from '../../lib/http/errors.js';
import type { Locations } from '../locations/locations.service.js';

type Db = Pick<PrismaClient, 'deliveryZoneArea' | 'deliveryZone'>;

/**
 * The delivery zone for an address (PDF 05 / 21): the zone listing the thana, else the zone listing
 * its district, else the default zone. Inactive zones are skipped (the default then applies).
 */
export async function zoneForThana(db: Db, loc: Locations, thanaId: number): Promise<DeliveryZone> {
  const thana = loc.thana.get(thanaId);
  if (!thana) throw notFound('Thana not found');
  const areas = await db.deliveryZoneArea.findMany({
    where: { OR: [{ thanaId }, { districtId: thana.districtId }] },
    select: { thanaId: true, districtId: true, zone: true },
  });
  const pick =
    areas.find((a) => a.thanaId === thanaId && a.zone.isActive) ??
    areas.find((a) => a.districtId === thana.districtId && a.zone.isActive);
  if (pick) return pick.zone;
  const fallback = await db.deliveryZone.findFirst({ where: { isDefault: true, isActive: true } });
  if (!fallback)
    throw new AppError(503, ErrorCode.SERVICE_UNAVAILABLE, 'Delivery is not available right now');
  return fallback;
}
