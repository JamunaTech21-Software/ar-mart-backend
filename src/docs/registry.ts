import { OpenAPIRegistry } from '@asteasolutions/zod-to-openapi';
import { z } from 'zod';

import { ErrorCode } from '../lib/http/errors.js';

/**
 * OpenAPI registry. Each module documents its endpoints in a `<module>.docs.ts` file with
 * `registry.registerPath(...)`, using the same Zod schemas the code validates with,
 * so the docs cannot drift from the code. Schema names/descriptions come from `.meta()`.
 */
export const registry = new OpenAPIRegistry();

export const ErrorCodeSchema = z
  .enum(Object.values(ErrorCode) as [ErrorCode, ...ErrorCode[]])
  .meta({ id: 'ErrorCode', description: 'Machine-readable error code (stable API contract).' });

export const FieldIssueSchema = z
  .object({
    location: z.enum(['body', 'query', 'params']),
    path: z.string().meta({ example: 'phone' }),
    message: z.string().meta({ example: 'Invalid input' }),
  })
  .meta({ id: 'FieldIssue' });

export const ErrorResponseSchema = z
  .object({
    success: z.literal(false),
    error: z.object({
      code: ErrorCodeSchema,
      message: z.string().meta({ example: 'Some fields are invalid' }),
      details: z.unknown().optional().meta({
        description: 'Extra information, e.g. a list of FieldIssue for VALIDATION_ERROR.',
      }),
    }),
  })
  .meta({ id: 'ErrorResponse' });

export const PaginationMetaSchema = z
  .object({
    page: z.number().int().meta({ example: 1 }),
    limit: z.number().int().meta({ example: 20 }),
    total: z.number().int().meta({ example: 64 }),
    totalPages: z.number().int().meta({ example: 4 }),
  })
  .meta({ id: 'PaginationMeta' });

/** `{ success: true, data: <schema> }` */
export function successResponse<T extends z.ZodType>(data: T) {
  return z.object({ success: z.literal(true), data });
}

/** `{ success: true, data: <schema>[], meta: PaginationMeta }` */
export function paginatedResponse<T extends z.ZodType>(item: T) {
  return z.object({ success: z.literal(true), data: z.array(item), meta: PaginationMetaSchema });
}

const ERROR_DESCRIPTIONS: Record<number, string> = {
  400: 'Bad request: VALIDATION_ERROR, INVALID_JSON or BAD_REQUEST',
  401: 'UNAUTHORIZED: not signed in or session expired',
  403: 'FORBIDDEN',
  404: 'NOT_FOUND',
  409: 'CONFLICT',
  413: 'PAYLOAD_TOO_LARGE',
  415: 'UNSUPPORTED_MEDIA_TYPE',
  429: 'TOO_MANY_REQUESTS (see RateLimit and Retry-After headers)',
  500: 'INTERNAL_ERROR',
  503: 'SERVICE_UNAVAILABLE',
};

/** Standard error responses for registerPath, e.g. `...errorResponses(400, 404)`. */
export function errorResponses(...statuses: (keyof typeof ERROR_DESCRIPTIONS)[]) {
  return Object.fromEntries(
    statuses.map((status) => [
      status,
      {
        description: ERROR_DESCRIPTIONS[status] ?? 'Error',
        content: { 'application/json': { schema: ErrorResponseSchema } },
      },
    ]),
  );
}
