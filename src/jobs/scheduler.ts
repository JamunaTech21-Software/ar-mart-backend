import { logger } from '../lib/logger.js';
import { prisma } from '../lib/prisma.js';
import { runCleanup } from './cleanup.js';

const HOUR = 3_600_000;

/**
 * Background jobs, run inside the API process (started by server.ts, never in tests).
 * Phase 3C adds the unpaid-order expiry here (every minute).
 */
export function startScheduler(): () => void {
  let running = false;
  const cleanup = async () => {
    if (running) return;
    running = true;
    try {
      const removed = await runCleanup(prisma);
      if (Object.values(removed).some((n) => n > 0)) logger.info({ removed }, 'Cleanup');
    } catch (error) {
      logger.warn({ err: error }, 'Cleanup failed');
    } finally {
      running = false;
    }
  };
  const first = setTimeout(() => void cleanup(), 30_000);
  const timer = setInterval(() => void cleanup(), HOUR);
  first.unref();
  timer.unref();
  return () => {
    clearTimeout(first);
    clearInterval(timer);
  };
}
