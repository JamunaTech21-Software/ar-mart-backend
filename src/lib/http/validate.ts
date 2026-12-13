import type { Request } from 'express';
import type { z } from 'zod';

import { type FieldIssue, validationError } from './errors.js';

type Location = FieldIssue['location'];

interface Schemas {
  body?: z.ZodType;
  query?: z.ZodType;
  params?: z.ZodType;
}

type Parsed<S extends Schemas> = {
  [K in keyof S]: S[K] extends z.ZodType ? z.output<S[K]> : never;
};

/**
 * Validates request body, query and/or params with Zod and returns the typed, parsed values.
 * All problems from every location are collected and thrown together as one VALIDATION_ERROR (400).
 *
 *   const { body, params } = parseRequest(req, { body: CreateAddress, params: IdParam });
 */
export function parseRequest<S extends Schemas>(req: Request, schemas: S): Parsed<S> {
  const issues: FieldIssue[] = [];
  const result: Record<string, unknown> = {};
  const sources: Record<Location, unknown> = {
    body: req.body ?? {},
    query: req.query,
    params: req.params,
  };

  for (const location of ['params', 'query', 'body'] as const) {
    const schema = schemas[location];
    if (!schema) continue;
    const parsed = schema.safeParse(sources[location]);
    if (parsed.success) {
      result[location] = parsed.data;
    } else {
      for (const issue of parsed.error.issues) {
        issues.push({ location, path: issue.path.map(String).join('.'), message: issue.message });
      }
    }
  }

  if (issues.length > 0) throw validationError(issues);
  return result as Parsed<S>;
}
