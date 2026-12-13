import { z } from 'zod';

export const HealthSchema = z
  .object({
    status: z.literal('ok'),
    version: z.string().meta({ example: '0.1.0' }),
    env: z.enum(['development', 'test', 'production']),
    uptimeSeconds: z.number().int().meta({ example: 3600 }),
    time: z.iso.datetime().meta({ example: '2026-12-13T08:00:00.000Z' }),
    database: z.object({
      status: z.literal('up'),
      latencyMs: z.number().int().meta({ example: 3 }),
    }),
  })
  .meta({ id: 'Health', description: 'API and database are working.' });

export type Health = z.infer<typeof HealthSchema>;
