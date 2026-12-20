import type { PrismaClient } from '../../../generated/prisma/client.js';
import { SAMPLE_STAFF, SAMPLE_STAFF_PASSWORD } from '../../../modules/admin/sample-accounts.js';
import { hashPassword } from '../../../modules/auth/password.service.js';

/** One owner and one store manager for the admin panel. Existing accounts are left as they are. */
export async function seedSampleStaff(prisma: PrismaClient): Promise<void> {
  for (const staff of SAMPLE_STAFF) {
    const found = await prisma.adminUser.findUnique({ where: { email: staff.email } });
    if (found) continue;
    await prisma.adminUser.create({
      data: { ...staff, passwordHash: await hashPassword(SAMPLE_STAFF_PASSWORD) },
    });
    process.stdout.write(`[seed] sample-staff: ${staff.email} (${staff.role})\n`);
  }
}
