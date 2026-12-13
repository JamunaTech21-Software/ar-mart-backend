import { existsSync } from 'node:fs';
import { defineConfig } from 'prisma/config';

// The Prisma CLI does not read .env by itself. Load it when present (local development);
// in Docker the variables come from docker-compose.
if (existsSync('.env')) process.loadEnvFile('.env');

export default defineConfig({
  schema: 'prisma/schema.prisma',
  migrations: {
    path: 'prisma/migrations',
    seed: 'tsx src/db/seed/index.ts',
  },
  datasource: {
    // process.env (not env()) so `prisma generate` works without a database URL, e.g. in Docker builds.
    url: process.env.DATABASE_URL ?? '',
    // Development only: `prisma migrate dev` needs a scratch database to compare migrations.
    // The app's MySQL user may not create databases, so this uses a separate (root) login.
    // Not needed on the server (`migrate deploy` uses no shadow database).
    ...(process.env.SHADOW_DATABASE_URL
      ? { shadowDatabaseUrl: process.env.SHADOW_DATABASE_URL }
      : {}),
  },
});
