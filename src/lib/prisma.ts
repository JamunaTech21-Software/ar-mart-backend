import { PrismaMariaDb } from '@prisma/adapter-mariadb';

import { config } from '../config/env.js';
import { PrismaClient } from '../generated/prisma/client.js';

/**
 * The single Prisma client for the whole app (each client owns a connection pool).
 * MySQL is reached through the MariaDB driver adapter, as Prisma 7 requires.
 */
function createClient(): PrismaClient {
  const url = new URL(config.databaseUrl);
  const adapter = new PrismaMariaDb({
    host: url.hostname,
    port: Number(url.port || 3306),
    user: decodeURIComponent(url.username),
    password: decodeURIComponent(url.password),
    database: url.pathname.replace(/^\//, ''),
    connectionLimit: 10,
    // MySQL 8 uses caching_sha2_password; without TLS the driver must fetch the server's public key.
    allowPublicKeyRetrieval: true,
  });
  return new PrismaClient({ adapter });
}

export const prisma = createClient();
