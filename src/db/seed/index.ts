import { prisma } from '../../lib/prisma.js';
import { runSeeds } from './runner.js';
import { seedSteps } from './steps.js';

/** Entry point for `npm run seed` (tsx) and the Docker entrypoint (compiled JS). */
async function main(): Promise<void> {
  if (seedSteps.length === 0) {
    process.stdout.write('[seed] no seed steps defined yet\n');
    return;
  }
  const results = await runSeeds(prisma, seedSteps);
  for (const r of results) process.stdout.write(`[seed] ${r.name} (${String(r.ms)} ms)\n`);
  process.stdout.write(`[seed] done: ${String(results.length)} step(s)\n`);
}

try {
  await main();
} catch (error) {
  process.stderr.write(
    `[seed] failed: ${error instanceof Error ? (error.stack ?? error.message) : String(error)}\n`,
  );
  process.exitCode = 1;
} finally {
  await prisma.$disconnect();
}
