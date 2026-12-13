import type { Response } from 'express';

import type { ErrorCode } from './errors.js';

/**
 * Every API response has one of these two shapes (plan.md §5.2).
 *   success: { success: true, data, meta? }
 *   failure: { success: false, error: { code, message, details? } }
 */
export interface ApiSuccess<T, M = undefined> {
  success: true;
  data: T;
  meta?: M;
}

export interface ApiFailure {
  success: false;
  error: { code: ErrorCode; message: string; details?: unknown };
}

export interface PaginationMeta {
  page: number;
  limit: number;
  total: number;
  totalPages: number;
}

export function paginationMeta(page: number, limit: number, total: number): PaginationMeta {
  return { page, limit, total, totalPages: limit > 0 ? Math.ceil(total / limit) : 0 };
}

/** Sends `{ success: true, data, meta? }` with the given status (200 by default). */
export function sendOk(res: Response, data: unknown, meta?: unknown, status = 200): void {
  const body: ApiSuccess<unknown, unknown> =
    meta === undefined ? { success: true, data } : { success: true, data, meta };
  res.status(status).json(body);
}

/** Sends 201 Created with `{ success: true, data }`. */
export function sendCreated(res: Response, data: unknown): void {
  sendOk(res, data, undefined, 201);
}

/** Sends 204 No Content (no body). */
export function sendNoContent(res: Response): void {
  res.status(204).end();
}

export function failureBody(code: ErrorCode, message: string, details?: unknown): ApiFailure {
  return details === undefined
    ? { success: false, error: { code, message } }
    : { success: false, error: { code, message, details } };
}
