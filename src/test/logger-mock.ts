import { Writable } from 'node:stream';

import { pino } from 'pino';

/**
 * Test replacement for src/lib/logger.ts: same redaction rules, but lines are kept in memory.
 *   vi.mock('../../lib/logger.js', () => import('../../test/logger-mock.js'));
 */
export const logLines: Record<string, unknown>[] = [];

const sink = new Writable({
  write(chunk: Buffer, _encoding, callback) {
    for (const line of chunk.toString().split('\n')) {
      if (line.trim() !== '') logLines.push(JSON.parse(line) as Record<string, unknown>);
    }
    callback();
  },
});

export const logger = pino(
  {
    level: 'info',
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
  },
  sink,
);
