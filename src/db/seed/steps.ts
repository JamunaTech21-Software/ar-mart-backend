import { config } from '../../config/env.js';
import type { SeedStep } from './runner.js';
import { seedSampleCatalog } from './sample/catalog.js';
import { seedSampleContent } from './sample/content.js';
import { seedSampleCoupons } from './sample/coupons.js';
import { seedSampleCustomers } from './sample/customers.js';
import { copySampleImages } from './sample/images.js';
import { seedSampleOrders } from './sample/orders.js';
import { seedSampleNotifications } from './sample/notifications.js';
import { seedSampleStaff } from './sample/staff.js';

/** Sample data must never reach the live shop: these steps do nothing in production. */
function sampleOnly(step: SeedStep): SeedStep {
  return {
    name: step.name,
    run: async (prisma) => {
      if (config.isProduction) {
        process.stdout.write(
          `[seed] ${step.name}: skipped (sample data is not loaded in production)\n`,
        );
        return;
      }
      await step.run(prisma);
    },
  };
}

/**
 * Seed steps, run in this order. Order matters: a step may only depend on steps listed before it.
 * Rows the site always needs (home sections, store info, announcement bar) are created by the
 * migrations, not here, because the seed does not run on the server.
 */
export const seedSteps: readonly SeedStep[] = [
  sampleOnly({
    name: 'sample-images',
    run: async () => {
      const copied = await copySampleImages();
      process.stdout.write(`[seed] sample-images: ${String(copied)} copied to UPLOAD_DIR\n`);
    },
  }),
  sampleOnly({ name: 'sample-catalog', run: seedSampleCatalog }),
  sampleOnly({ name: 'sample-content', run: seedSampleContent }),
  sampleOnly({ name: 'sample-customers', run: seedSampleCustomers }),
  sampleOnly({ name: 'sample-coupons', run: seedSampleCoupons }),
  sampleOnly({ name: 'sample-orders', run: seedSampleOrders }),
  sampleOnly({ name: 'sample-staff', run: seedSampleStaff }),
  sampleOnly({ name: 'sample-notifications', run: seedSampleNotifications }),
];
