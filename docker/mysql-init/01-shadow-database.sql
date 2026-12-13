-- Runs once, when the MySQL data volume is first created.
-- Empty scratch database used only by `prisma migrate dev` in development (SHADOW_DATABASE_URL).
CREATE DATABASE IF NOT EXISTS armart_shadow CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
