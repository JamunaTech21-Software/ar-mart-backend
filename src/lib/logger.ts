import { pino } from 'pino';

import { config } from '../config/env.js';

/**
 * Application logger (JSON lines; readable colours when developing in a terminal).
 * Secrets in request logs are redacted. Use `req.log` inside requests so lines carry the request id.
 */
const pretty = config.env === 'development' && process.stdout.isTTY;

export const logger = pino({
  level: config.logLevel,
  base: { service: 'ar-mart-api' },
  redact: {
    paths: [
      'req.headers.authorization',
      'req.headers.cookie',
      'req.headers["x-internal-key"]',
      'res.headers["set-cookie"]',
      '*.password',
      '*.otp',
      '*.token',
    ],
    censor: '[redacted]',
  },
  ...(pretty
    ? {
        transport: {
          target: 'pino-pretty',
          options: { colorize: true, translateTime: 'SYS:HH:MM:ss' },
        },
      }
    : {}),
});
