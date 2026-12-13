import type { PrismaClient } from '../../generated/prisma/client.js';

export type DatabaseHealth =
  { status: 'up'; latencyMs: number } | { status: 'down'; reason: string };

/** Runs `SELECT 1` against MySQL, giving up after `timeoutMs`. Never throws. */
export async function checkDatabase(
  prisma: Pick<PrismaClient, '$queryRaw'>,
  timeoutMs = 2000,
): Promise<DatabaseHealth> {
  const started = performance.now();
  let timer: NodeJS.Timeout | undefined;
  const timeout = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => {
      reject(new Error(`timed out after ${String(timeoutMs)} ms`));
    }, timeoutMs);
  });
  try {
    await Promise.race([prisma.$queryRaw`SELECT 1`, timeout]);
    return { status: 'up', latencyMs: Math.round(performance.now() - started) };
  } catch (error) {
    return { status: 'down', reason: error instanceof Error ? error.message : String(error) };
  } finally {
    clearTimeout(timer);
  }
}
