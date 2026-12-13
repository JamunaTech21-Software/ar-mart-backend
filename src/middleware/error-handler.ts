import type { ErrorRequestHandler } from 'express';
import { ZodError } from 'zod';

import { Prisma } from '../generated/prisma/client.js';
import { AppError, ErrorCode, type FieldIssue } from '../lib/http/errors.js';
import { failureBody } from '../lib/http/response.js';

interface HttpLikeError {
  status?: number;
  statusCode?: number;
  type?: string;
  expose?: boolean;
  message?: string;
}

/** Maps any thrown value to { status, code, message, details? } that is safe to send to a client. */
export function toHttpError(error: unknown): {
  status: number;
  code: ErrorCode;
  message: string;
  details?: unknown;
} {
  if (error instanceof AppError) {
    return {
      status: error.status,
      code: error.code,
      message: error.message,
      details: error.details,
    };
  }

  if (error instanceof ZodError) {
    const details: FieldIssue[] = error.issues.map((issue) => ({
      location: 'body',
      path: issue.path.map(String).join('.'),
      message: issue.message,
    }));
    return {
      status: 400,
      code: ErrorCode.VALIDATION_ERROR,
      message: 'Some fields are invalid',
      details,
    };
  }

  if (error instanceof Prisma.PrismaClientKnownRequestError) {
    if (error.code === 'P2002') {
      return { status: 409, code: ErrorCode.CONFLICT, message: 'This already exists' };
    }
    if (error.code === 'P2025') {
      return { status: 404, code: ErrorCode.NOT_FOUND, message: 'Not found' };
    }
  }

  // Errors from Express's body parser (express.json / urlencoded).
  const http = (typeof error === 'object' && error !== null ? error : {}) as HttpLikeError;
  switch (http.type) {
    case 'entity.parse.failed':
      return {
        status: 400,
        code: ErrorCode.INVALID_JSON,
        message: 'The request body is not valid JSON',
      };
    case 'entity.too.large':
      return {
        status: 413,
        code: ErrorCode.PAYLOAD_TOO_LARGE,
        message: 'The request body is too large',
      };
    case 'charset.unsupported':
    case 'encoding.unsupported':
      return {
        status: 415,
        code: ErrorCode.UNSUPPORTED_MEDIA_TYPE,
        message: 'Unsupported request encoding',
      };
  }
  const status = http.status ?? http.statusCode;
  if (status !== undefined && status >= 400 && status < 500 && http.expose === true) {
    return { status, code: ErrorCode.BAD_REQUEST, message: http.message ?? 'Bad request' };
  }

  return {
    status: 500,
    code: ErrorCode.INTERNAL_ERROR,
    message: 'Something went wrong. Please try again.',
  };
}

/**
 * Final error handler: every error leaves the API as
 * { success: false, error: { code, message, details? } }.
 * Unexpected (5xx) errors are logged with their stack and never leak internals to the client.
 */
export const errorHandler: ErrorRequestHandler = (error, req, res, next) => {
  if (res.headersSent) {
    next(error);
    return;
  }
  const { status, code, message, details } = toHttpError(error);
  if (status >= 500) {
    req.log.error({ err: error }, 'Unhandled error');
  }
  res.status(status).json(failureBody(code, message, details));
};
