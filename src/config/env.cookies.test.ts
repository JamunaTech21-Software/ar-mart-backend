import { describe, expect, it } from 'vitest';

import { parseConfig } from './env.js';

const base = {
  DATABASE_URL: 'mysql://u:p@localhost:3306/db',
  JWT_ACCESS_SECRET: 'a'.repeat(40),
  JWT_REFRESH_SECRET: 'b'.repeat(40),
  CORS_ORIGINS: 'http://localhost:3000',
  PUBLIC_URL: 'http://localhost:4100',
};

describe('cookie settings', () => {
  it('SameSite=Lax by default; Secure only in production', () => {
    expect(parseConfig(base).cookies).toEqual({
      secure: false,
      sameSite: 'lax',
      adminSameSite: 'strict',
    });
    const production = {
      ...base,
      NODE_ENV: 'production',
      ALLOW_MOCK_MESSAGES_IN_PRODUCTION: 'true',
    };
    expect(parseConfig(production).cookies).toEqual({
      secure: true,
      sameSite: 'lax',
      adminSameSite: 'strict',
    });
  });

  it('CROSS_SITE_COOKIES=true → SameSite=None, always Secure', () => {
    expect(parseConfig({ ...base, CROSS_SITE_COOKIES: 'true' }).cookies).toEqual({
      secure: true,
      sameSite: 'none',
      adminSameSite: 'none',
    });
  });
});
