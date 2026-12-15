import type { PrismaClient } from '../../../generated/prisma/client.js';
import { hashPassword } from '../../../modules/auth/password.service.js';

/**
 * A sample customer for trying the sign-in and account pages (PDF 08, 09). Development only.
 * Sign in with email + password, or with the phone: the OTP code is in the API log
 * (`docker compose logs api | grep "mock SMS"`).
 */
export const SAMPLE_CUSTOMER = {
  name: 'Rahima Akter',
  phone: '01712345678',
  email: 'rahima@example.com',
  password: 'armart-demo-123',
} as const;

/** PDF 09 "Saved addresses": Home (default) in Dhanmondi, Office in Karwan Bazar (Tejgaon). */
const SAMPLE_ADDRESSES = [
  { label: 'HOME', addressLine: 'House 12, Road 5', thana: 'Dhanmondi', isDefault: true },
  { label: 'OFFICE', addressLine: 'Level 7, Karwan Bazar', thana: 'Tejgaon', isDefault: false },
] as const;

async function seedSampleAddresses(prisma: PrismaClient, customerId: number): Promise<number> {
  if ((await prisma.address.count({ where: { customerId } })) > 0) return 0;
  const district = await prisma.district.findFirstOrThrow({ where: { nameEn: 'Dhaka' } });
  for (const a of SAMPLE_ADDRESSES) {
    const thana = await prisma.thana.findFirstOrThrow({
      where: { districtId: district.id, nameEn: a.thana },
    });
    await prisma.address.create({
      data: {
        customerId,
        label: a.label,
        recipientName: SAMPLE_CUSTOMER.name,
        phone: SAMPLE_CUSTOMER.phone,
        divisionId: district.divisionId,
        districtId: district.id,
        thanaId: thana.id,
        addressLine: a.addressLine,
        isDefault: a.isDefault,
      },
    });
  }
  return SAMPLE_ADDRESSES.length;
}

/** Two hearts already filled, so the wishlist page and header badge have something to show. */
const SAMPLE_WISHLIST = ['garam-masala', 'cumin-powder'];

async function seedSampleWishlist(prisma: PrismaClient, customerId: number): Promise<void> {
  if ((await prisma.wishlistItem.count({ where: { customerId } })) > 0) return;
  const products = await prisma.product.findMany({
    where: { slug: { in: SAMPLE_WISHLIST } },
    select: { id: true },
  });
  await prisma.wishlistItem.createMany({
    data: products.map((p) => ({ customerId, productId: p.id })),
    skipDuplicates: true,
  });
}

export async function seedSampleCustomers(prisma: PrismaClient): Promise<void> {
  const existing = await prisma.customer.findFirst({
    where: { OR: [{ phone: SAMPLE_CUSTOMER.phone }, { email: SAMPLE_CUSTOMER.email }] },
    select: { id: true },
  });
  if (existing) {
    const added = await seedSampleAddresses(prisma, existing.id);
    await seedSampleWishlist(prisma, existing.id);
    process.stdout.write(
      `[seed] sample-customers: already there (${String(added)} addresses added)\n`,
    );
    return;
  }
  const created = await prisma.customer.create({
    data: {
      name: SAMPLE_CUSTOMER.name,
      phone: SAMPLE_CUSTOMER.phone,
      phoneVerifiedAt: new Date(),
      email: SAMPLE_CUSTOMER.email,
      passwordHash: await hashPassword(SAMPLE_CUSTOMER.password),
    },
  });
  await seedSampleAddresses(prisma, created.id);
  await seedSampleWishlist(prisma, created.id);
  process.stdout.write(
    `[seed] sample-customers: ${SAMPLE_CUSTOMER.email} / ${SAMPLE_CUSTOMER.password}\n`,
  );
}
