import type { PrismaClient } from '../../generated/prisma/client.js';

/**
 * A seed step loads one kind of sample/reference data.
 * It MUST be idempotent: use upsert or "create if missing", never plain create,
 * so `npm run seed` can run any number of times without duplicates.
 */
export interface SeedStep {
  /** Unique, stable name, e.g. "categories". */
  name: string;
  run: (prisma: PrismaClient) => Promise<void>;
}

export interface SeedResult {
  name: string;
  ms: number;
}

/** Runs the steps in order and records each one in seed_history. Stops at the first failure. */
export async function runSeeds(
  prisma: PrismaClient,
  steps: readonly SeedStep[],
): Promise<SeedResult[]> {
  const names = new Set<string>();
  for (const step of steps) {
    if (names.has(step.name)) throw new Error(`Duplicate seed step name: ${step.name}`);
    names.add(step.name);
  }

  const results: SeedResult[] = [];
  for (const step of steps) {
    const started = performance.now();
    await step.run(prisma);
    await prisma.seedHistory.upsert({
      where: { name: step.name },
      create: { name: step.name },
      update: { runCount: { increment: 1 }, lastRunAt: new Date() },
    });
    results.push({ name: step.name, ms: Math.round(performance.now() - started) });
  }
  return results;
}
