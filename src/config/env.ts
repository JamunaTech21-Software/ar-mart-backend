import { existsSync } from 'node:fs';
import path from 'node:path';
import { z } from 'zod';

/**
 * Environment configuration.
 *
 * Every setting the app reads comes from here; nothing else touches process.env.
 * Values are validated on start-up and the app refuses to start with a clear list
 * of problems if anything is missing or invalid. See .env.example for every variable.
 */

/** Example secrets from .env.example: fine for local development, refused in production. */
const EXAMPLE_SECRETS = new Set([
  'dev-only-access-secret-change-me-0123456789abcdef',
  'dev-only-refresh-secret-change-me-0123456789abcdef',
]);

const csvUrls = z
  .string()
  .min(1, 'must list at least one origin')
  .transform((value) =>
    value
      .split(',')
      .map((origin) => origin.trim().replace(/\/+$/, ''))
      .filter(Boolean),
  )
  .pipe(z.array(z.url({ error: 'each origin must be a full URL, e.g. https://armart.com' })));

const secret = z.string().min(32, 'must be at least 32 characters');

const schema = z
  .object({
    NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
    PORT: z.coerce
      .number({ error: 'must be a number' })
      .int('must be a whole number')
      .min(1, 'must be between 1 and 65535')
      .max(65535, 'must be between 1 and 65535')
      .default(4100),

    DATABASE_URL: z
      .string({ error: 'is required' })
      .regex(/^mysql:\/\/.+/, 'must be a MySQL URL: mysql://user:password@host:port/database'),

    JWT_ACCESS_SECRET: secret,
    JWT_REFRESH_SECRET: secret,
    JWT_ACCESS_TTL: z
      .string()
      .regex(/^\d+[smhd]$/, 'must look like 15m, 1h or 30d')
      .default('15m'),
    JWT_REFRESH_TTL: z
      .string()
      .regex(/^\d+[smhd]$/, 'must look like 15m, 1h or 30d')
      .default('30d'),

    CORS_ORIGINS: csvUrls,
    PUBLIC_URL: z.url({ error: 'must be a full URL, e.g. https://api.armart.com' }),

    UPLOAD_DIR: z.string().min(1).default('uploads'),
    MAX_UPLOAD_MB: z.coerce
      .number({ error: 'must be a number' })
      .positive('must be greater than 0')
      .max(100, 'must be 100 or less')
      .default(10),

    STRIPE_SECRET_KEY: z
      .string()
      .regex(/^sk_(test|live)_/, 'must start with sk_test_ or sk_live_')
      .optional(),
    STRIPE_PUBLISHABLE_KEY: z
      .string()
      .regex(/^pk_(test|live)_/, 'must start with pk_test_ or pk_live_')
      .optional(),
    STRIPE_WEBHOOK_SECRET: z
      .string()
      .regex(/^whsec_/, 'must start with whsec_')
      .optional(),

    // Only the mock provider exists until go-live (Phase 10); add real providers to this list.
    SMS_PROVIDER: z.enum(['mock']).default('mock'),
    // Mock messages (SMS codes, password reset links) go to the server log. Refused in production
    // unless this is true: only for a demo server whose log only the team can read.
    ALLOW_MOCK_MESSAGES_IN_PRODUCTION: z
      .enum(['true', 'false'], { error: 'must be true or false' })
      .default('false')
      .transform((value) => value === 'true'),
    // Admin sign-in: false = email and password; true = also a code by SMS. Switch it on only with a real
    // SMS provider, otherwise staff cannot read their code.
    ADMIN_SMS_CODE: z
      .enum(['true', 'false'], { error: 'must be true or false' })
      .default('false')
      .transform((value) => value === 'true'),
    // Storefront address for links in messages (password reset). Defaults to the first CORS origin.
    STOREFRONT_URL: z.url({ error: 'must be a full URL, e.g. https://armart.com' }).optional(),

    // Demo only: the storefront runs on another site than the API (e.g. localhost:3000 calling a
    // tunnel URL). Cookies become SameSite=None; Secure, so the API must be reached over HTTPS.
    CROSS_SITE_COOKIES: z
      .enum(['true', 'false'], { error: 'must be true or false' })
      .default('false')
      .transform((value) => value === 'true'),

    // Test tool: POST /dev/orders/:orderNo/status, until the admin can do it (Phase 7). Anyone who can
    // reach the API can use it, so it is off by default and refused in production.
    DEV_ORDER_STATUS: z
      .enum(['true', 'false'], { error: 'must be true or false' })
      .default('false')
      .transform((value) => value === 'true'),

    LOG_LEVEL: z
      .enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent'])
      .default('info'),

    // How many reverse proxies sit in front of the API (0 locally, 1 behind nginx/Caddy on the server).
    // Needed so client IPs (rate limiting, logs) come from X-Forwarded-For instead of the proxy.
    TRUST_PROXY: z.coerce
      .number({ error: 'must be a number' })
      .int('must be a whole number')
      .min(0, 'must be 0 or more')
      .max(5, 'must be 5 or less')
      .default(0),

    // General rate limit per client IP for /api routes.
    RATE_LIMIT_WINDOW_SECONDS: z.coerce
      .number({ error: 'must be a number' })
      .int('must be a whole number')
      .positive('must be greater than 0')
      .default(60),
    RATE_LIMIT_MAX: z.coerce
      .number({ error: 'must be a number' })
      .int('must be a whole number')
      .positive('must be greater than 0')
      .default(300),

    // Serve the API docs (Swagger UI) at /api/docs and the spec at /api/docs/openapi.json.
    API_DOCS: z
      .enum(['true', 'false'], { error: 'must be true or false' })
      .default('true')
      .transform((value) => value === 'true'),

    // Optional shared secret for the Next.js server (SSR on Vercel). Requests carrying it in the
    // X-Internal-Key header skip the general per-IP rate limit, because many shoppers share Vercel's IPs.
    INTERNAL_API_KEY: secret.optional(),
  })
  .superRefine((env, ctx) => {
    const [secretKey, publishableKey] = [env.STRIPE_SECRET_KEY, env.STRIPE_PUBLISHABLE_KEY];
    if (secretKey && publishableKey && secretKey.slice(3, 7) !== publishableKey.slice(3, 7)) {
      ctx.addIssue({
        code: 'custom',
        path: ['STRIPE_PUBLISHABLE_KEY'],
        message: 'and STRIPE_SECRET_KEY must both be test keys or both be live keys',
      });
    }
    if (env.NODE_ENV !== 'production') return;
    for (const key of ['JWT_ACCESS_SECRET', 'JWT_REFRESH_SECRET'] as const) {
      if (EXAMPLE_SECRETS.has(env[key])) {
        ctx.addIssue({
          code: 'custom',
          path: [key],
          message: 'still uses the example value; generate a real secret for production',
        });
      }
    }
    // SMS_PROVIDER is only 'mock' until a real provider is added; then also check `=== 'mock'`.
    if (!env.ALLOW_MOCK_MESSAGES_IN_PRODUCTION) {
      ctx.addIssue({
        code: 'custom',
        path: ['SMS_PROVIDER'],
        message:
          'mock only writes codes to the log; choose a real provider (or set ALLOW_MOCK_MESSAGES_IN_PRODUCTION=true for a demo)',
      });
    }
    if (env.DEV_ORDER_STATUS) {
      ctx.addIssue({
        code: 'custom',
        path: ['DEV_ORDER_STATUS'],
        message: 'is a test tool that lets anyone change orders; remove it in production',
      });
    }
    if (env.JWT_ACCESS_SECRET === env.JWT_REFRESH_SECRET) {
      ctx.addIssue({
        code: 'custom',
        path: ['JWT_REFRESH_SECRET'],
        message: 'must be different from JWT_ACCESS_SECRET',
      });
    }
  });

/** Blank values ("KEY=") count as not set, so defaults and "required" messages apply. */
function withoutBlanks(source: NodeJS.ProcessEnv): Record<string, string> {
  const result: Record<string, string> = {};
  for (const [key, value] of Object.entries(source)) {
    if (value !== undefined && value.trim() !== '') result[key] = value.trim();
  }
  return result;
}

function build(env: z.infer<typeof schema>) {
  return {
    env: env.NODE_ENV,
    isProduction: env.NODE_ENV === 'production',
    port: env.PORT,
    databaseUrl: env.DATABASE_URL,
    jwt: {
      accessSecret: env.JWT_ACCESS_SECRET,
      refreshSecret: env.JWT_REFRESH_SECRET,
      accessTtl: env.JWT_ACCESS_TTL,
      refreshTtl: env.JWT_REFRESH_TTL,
    },
    corsOrigins: env.CORS_ORIGINS,
    publicUrl: env.PUBLIC_URL.replace(/\/+$/, ''),
    uploads: {
      dir: path.resolve(env.UPLOAD_DIR),
      maxBytes: Math.floor(env.MAX_UPLOAD_MB * 1024 * 1024),
    },
    /** Card payments need all three keys; null = Card is switched off. */
    stripe:
      env.STRIPE_SECRET_KEY && env.STRIPE_PUBLISHABLE_KEY && env.STRIPE_WEBHOOK_SECRET
        ? {
            secretKey: env.STRIPE_SECRET_KEY,
            publishableKey: env.STRIPE_PUBLISHABLE_KEY,
            webhookSecret: env.STRIPE_WEBHOOK_SECRET,
          }
        : null,
    sms: { provider: env.SMS_PROVIDER },
    /** Staff also need a code by SMS to sign in. */
    adminSmsCode: env.ADMIN_SMS_CODE,
    /** Mock SMS / email are allowed (always outside production). */
    mockMessagesAllowed: env.NODE_ENV !== 'production' || env.ALLOW_MOCK_MESSAGES_IN_PRODUCTION,
    storefrontUrl: (env.STOREFRONT_URL ?? env.CORS_ORIGINS[0] ?? 'http://localhost:3000').replace(
      /\/+$/,
      '',
    ),
    /**
     * Login and cart cookies: Secure on HTTPS (production); plain http://localhost works in
     * development. SameSite=None (only with CROSS_SITE_COOKIES) is accepted by browsers only with Secure.
     */
    cookies: {
      secure: env.NODE_ENV === 'production' || env.CROSS_SITE_COOKIES,
      sameSite: env.CROSS_SITE_COOKIES ? ('none' as const) : ('lax' as const),
      /** Admin cookies are never sent when another site links to or calls us. */
      adminSameSite: env.CROSS_SITE_COOKIES ? ('none' as const) : ('strict' as const),
    },
    devOrderStatus: env.DEV_ORDER_STATUS,
    logLevel: env.LOG_LEVEL,
    trustProxy: env.TRUST_PROXY,
    rateLimit: {
      windowMs: env.RATE_LIMIT_WINDOW_SECONDS * 1000,
      max: env.RATE_LIMIT_MAX,
    },
    internalApiKey: env.INTERNAL_API_KEY ?? null,
    apiDocs: env.API_DOCS,
  } as const;
}

export type Config = ReturnType<typeof build>;

export class ConfigError extends Error {
  constructor(public readonly problems: string[]) {
    super(
      `Invalid environment configuration:\n${problems.map((p) => `  - ${p}`).join('\n')}\n` +
        'Fix your .env file (see .env.example for every variable).',
    );
    this.name = 'ConfigError';
  }
}

/** Validates an environment object and returns the typed config, or throws ConfigError. */
export function parseConfig(source: NodeJS.ProcessEnv): Config {
  const values = withoutBlanks(source);
  const result = schema.safeParse(values);
  if (!result.success) {
    const problems = result.error.issues.map((issue) => {
      const key = String(issue.path[0] ?? '(env)');
      const message = key in values ? issue.message : 'is required';
      return `${key}: ${message}`;
    });
    throw new ConfigError([...new Set(problems)]);
  }
  return Object.freeze(build(result.data));
}

/**
 * Loads .env from the working directory when present (local `npm run dev`).
 * In Docker, variables come from docker-compose (env_file) and no .env is inside the image.
 */
function loadDotEnv(): void {
  const file = path.resolve('.env');
  if (existsSync(file)) process.loadEnvFile(file);
}

function loadConfig(): Config {
  loadDotEnv();
  try {
    return parseConfig(process.env);
  } catch (error) {
    if (error instanceof ConfigError) {
      process.stderr.write(`\n${error.message}\n\n`);
      process.exit(1);
    }
    throw error;
  }
}

export const config: Config = loadConfig();
