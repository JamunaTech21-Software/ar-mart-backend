import { logger } from '../lib/logger.js';
import { prisma } from '../lib/prisma.js';
import { expireUnpaidOrders } from '../modules/payments/payments.service.js';
import { runCleanup } from './cleanup.js';

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;

/** Runs a job after 30 seconds and then at an interval, never twice at once. Returns stop(). */
function every(interval: number, name: string, job: () => Promise<void>): () => void {
  let running = false;
  const run = async () => {
    if (running) return;
    running = true;
    try {
      await job();
    } catch (error) {
      logger.warn({ err: error }, `${name} failed`);
    } finally {
      running = false;
    }
  };
  const first = setTimeout(() => void run(), MINUTE / 2);
  const timer = setInterval(() => void run(), interval);
  first.unref();
  timer.unref();
  return () => {
    clearTimeout(first);
    clearInterval(timer);
  };
}

/** Background jobs, run inside the API process (started by server.ts, never in tests). */
export function startScheduler(): () => void {
  const jobs = [
    every(HOUR, 'Cleanup', async () => {
      const removed = await runCleanup(prisma);
      if (Object.values(removed).some((n) => n > 0)) logger.info({ removed }, 'Cleanup');
    }),
    every(MINUTE, 'Unpaid order expiry', async () => {
      await expireUnpaidOrders(prisma);
    }),
  ];
  return () => {
    for (const stop of jobs) stop();
  };
}
