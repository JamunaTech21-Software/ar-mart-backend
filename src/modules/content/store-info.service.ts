import type { z } from 'zod';

import type { PrismaClient } from '../../generated/prisma/client.js';
import { logger } from '../../lib/logger.js';
import {
  DeliveryHighlightsSchema,
  FooterColumnsSchema,
  SocialLinksSchema,
} from './content.schemas.js';
import type { StoreInfo } from './store-info.schemas.js';

/** Bangladeshi number → wa.me link: "01700-000000" → https://wa.me/8801700000000 */
export function whatsappUrl(number: string | null): string | null {
  if (number === null) return null;
  let digits = number.replace(/\D/g, '');
  if (digits.startsWith('0')) digits = `88${digits}`;
  return digits.length >= 10 ? `https://wa.me/${digits}` : null;
}

/** Reads a JSON column through its schema; a bad value is logged and replaced by [] so pages still render. */
function readJson<T>(schema: z.ZodType<T[]>, value: unknown, field: string): T[] {
  if (value === null || value === undefined) return [];
  const parsed = schema.safeParse(value);
  if (parsed.success) return parsed.data;
  logger.warn(
    { field, issues: parsed.error.issues.slice(0, 5) },
    'Invalid JSON in store_info; returning []',
  );
  return [];
}

export async function getStoreInfo(
  db: Pick<PrismaClient, 'storeInfo' | 'announcementBar'>,
): Promise<StoreInfo> {
  const [info, bar] = await Promise.all([
    db.storeInfo.findUnique({ where: { id: 1 } }),
    db.announcementBar.findUnique({ where: { id: 1 } }),
  ]);
  const hasAnnouncement =
    bar !== null && bar.isActive && (bar.textBn !== null || bar.textEn !== null);
  return {
    taglineBn: info?.taglineBn ?? null,
    taglineEn: info?.taglineEn ?? null,
    hotline: info?.hotline ?? null,
    whatsapp: info?.whatsapp ?? null,
    whatsappUrl: whatsappUrl(info?.whatsapp ?? null),
    email: info?.email ?? null,
    addressBn: info?.addressBn ?? null,
    addressEn: info?.addressEn ?? null,
    socialLinks: readJson(SocialLinksSchema, info?.socialLinks, 'socialLinks'),
    footerColumns: readJson(FooterColumnsSchema, info?.footerColumns, 'footerColumns'),
    deliveryHighlights: readJson(
      DeliveryHighlightsSchema,
      info?.deliveryHighlights,
      'deliveryHighlights',
    ),
    announcement: hasAnnouncement ? { textBn: bar.textBn, textEn: bar.textEn } : null,
  };
}
