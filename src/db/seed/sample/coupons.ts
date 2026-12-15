import type { PrismaClient } from '../../../generated/prisma/client.js';

/**
 * Sample coupons from the coupons page (PDF 19). Development only: the live shop's coupons are made
 * in the admin. Dates are fixed so each code shows one state: ARMART10 and FREEDEL always work,
 * WINTER50 is scheduled, EID100 has expired. Applied from Phase 3B.
 */
const SAMPLE_COUPONS = [
  {
    code: 'ARMART10',
    type: 'PERCENT',
    value: 10,
    minOrder: 50_000,
    usageLimit: 1000,
    startsAt: null,
    endsAt: null,
  },
  {
    code: 'FREEDEL',
    type: 'FREE_DELIVERY',
    value: 0,
    minOrder: 50_000,
    usageLimit: null,
    startsAt: null,
    endsAt: null,
  },
  {
    code: 'WINTER50',
    type: 'FIXED',
    value: 5_000,
    minOrder: 60_000,
    usageLimit: 500,
    startsAt: new Date('2027-12-15T00:00:00+06:00'),
    endsAt: new Date('2027-12-31T23:59:59+06:00'),
  },
  {
    code: 'EID100',
    type: 'FIXED',
    value: 10_000,
    minOrder: 120_000,
    usageLimit: 800,
    startsAt: new Date('2026-06-01T00:00:00+06:00'),
    endsAt: new Date('2026-06-30T23:59:59+06:00'),
  },
] as const;

export async function seedSampleCoupons(prisma: PrismaClient): Promise<void> {
  let added = 0;
  for (const c of SAMPLE_COUPONS) {
    const exists = await prisma.coupon.findUnique({
      where: { code: c.code },
      select: { id: true },
    });
    if (exists) continue;
    await prisma.coupon.create({ data: { ...c } });
    added++;
  }
  process.stdout.write(`[seed] sample-coupons: ${String(added)} added\n`);
}
