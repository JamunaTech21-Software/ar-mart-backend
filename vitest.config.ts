import { tmpdir } from 'node:os';
import path from 'node:path';

import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['src/**/*.test.ts'],
    environment: 'node',
    restoreMocks: true,
    // Valid settings for tests; they take precedence over a local .env.
    env: {
      NODE_ENV: 'test',
      DATABASE_URL: 'mysql://test:test@localhost:3310/test',
      JWT_ACCESS_SECRET: 'test-access-secret-0123456789abcdef0123',
      JWT_REFRESH_SECRET: 'test-refresh-secret-0123456789abcdef012',
      CORS_ORIGINS: 'http://localhost:3000',
      PUBLIC_URL: 'http://localhost:4100',
      LOG_LEVEL: 'info',
      TRUST_PROXY: '0',
      UPLOAD_DIR: path.join(tmpdir(), 'armart-test-uploads'),
      MAX_UPLOAD_MB: '1',
    },
  },
});
