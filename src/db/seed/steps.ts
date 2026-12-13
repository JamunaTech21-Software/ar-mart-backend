import type { SeedStep } from './runner.js';

/**
 * Seed steps, run in this order. Each phase adds its own (e.g. P1-BE-03 adds the catalog).
 * Order matters: a step may only depend on steps listed before it.
 */
export const seedSteps: readonly SeedStep[] = [];
