import { createApp } from './app.js';
import { config } from './config/env.js';
import { startScheduler } from './jobs/scheduler.js';
import { logger } from './lib/logger.js';
import { prisma } from './lib/prisma.js';

const app = createApp();
const stopScheduler = startScheduler();

const server = app.listen(config.port, () => {
  logger.info(
    { env: config.env, port: config.port, cardPayments: config.stripe !== null },
    'AR Mart API listening',
  );
});

function shutdown(signal: string): void {
  logger.info({ signal }, 'Shutting down');
  stopScheduler();
  server.close(() => {
    prisma
      .$disconnect()
      .catch(() => undefined)
      .finally(() => process.exit(0));
  });
}

process.on('SIGINT', () => {
  shutdown('SIGINT');
});
process.on('SIGTERM', () => {
  shutdown('SIGTERM');
});
