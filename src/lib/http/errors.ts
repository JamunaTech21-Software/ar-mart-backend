/**
 * Error codes returned to clients in `error.code`. The frontend may branch on these,
 * so treat them as part of the API contract: add new ones, never rename.
 */
export const ErrorCode = {
  BAD_REQUEST: 'BAD_REQUEST',
  INVALID_JSON: 'INVALID_JSON',
  VALIDATION_ERROR: 'VALIDATION_ERROR',
  UNAUTHORIZED: 'UNAUTHORIZED',
  FORBIDDEN: 'FORBIDDEN',
  NOT_FOUND: 'NOT_FOUND',
  CONFLICT: 'CONFLICT',
  PAYLOAD_TOO_LARGE: 'PAYLOAD_TOO_LARGE',
  UNSUPPORTED_MEDIA_TYPE: 'UNSUPPORTED_MEDIA_TYPE',
  TOO_MANY_REQUESTS: 'TOO_MANY_REQUESTS',
  INTERNAL_ERROR: 'INTERNAL_ERROR',
  SERVICE_UNAVAILABLE: 'SERVICE_UNAVAILABLE',
  // Sign-in (Phase 2)
  OTP_INVALID: 'OTP_INVALID',
  OTP_EXPIRED: 'OTP_EXPIRED',
  REGISTRATION_REQUIRED: 'REGISTRATION_REQUIRED',
  INVALID_CREDENTIALS: 'INVALID_CREDENTIALS',
  TOKEN_INVALID: 'TOKEN_INVALID',
  ACCOUNT_BLOCKED: 'ACCOUNT_BLOCKED',
  // Cart and checkout (Phase 3)
  OUT_OF_STOCK: 'OUT_OF_STOCK',
  CART_FULL: 'CART_FULL',
  COUPON_INVALID: 'COUPON_INVALID',
  CART_EMPTY: 'CART_EMPTY',
  CART_CHANGED: 'CART_CHANGED',
  PRICE_CHANGED: 'PRICE_CHANGED',
  MINIMUM_ORDER_NOT_MET: 'MINIMUM_ORDER_NOT_MET',
  PAYMENT_METHOD_UNAVAILABLE: 'PAYMENT_METHOD_UNAVAILABLE',
  PAYMENT_EXPIRED: 'PAYMENT_EXPIRED',
  // Admin catalog (Phase 6)
  PRODUCT_INCOMPLETE: 'PRODUCT_INCOMPLETE',
} as const;

export type ErrorCode = (typeof ErrorCode)[keyof typeof ErrorCode];

/** One problem in a request, e.g. { location: 'body', path: 'items.0.qty', message: '...' }. */
export interface FieldIssue {
  location: 'body' | 'query' | 'params';
  path: string;
  message: string;
}

/**
 * An error with a safe, client-facing message. Throw it anywhere (including async handlers);
 * the error handler turns it into `{ success: false, error: { code, message, details? } }`.
 */
export class AppError extends Error {
  constructor(
    public readonly status: number,
    public readonly code: ErrorCode,
    message: string,
    public readonly details?: unknown,
  ) {
    super(message);
    this.name = 'AppError';
  }
}

export const badRequest = (message = 'Bad request', details?: unknown) =>
  new AppError(400, ErrorCode.BAD_REQUEST, message, details);

export const validationError = (issues: FieldIssue[]) =>
  new AppError(400, ErrorCode.VALIDATION_ERROR, 'Some fields are invalid', issues);

export const unauthorized = (message = 'Please sign in to continue') =>
  new AppError(401, ErrorCode.UNAUTHORIZED, message);

export const forbidden = (message = 'You do not have permission to do this') =>
  new AppError(403, ErrorCode.FORBIDDEN, message);

export const notFound = (message = 'Not found') => new AppError(404, ErrorCode.NOT_FOUND, message);

export const conflict = (message = 'This already exists', details?: unknown) =>
  new AppError(409, ErrorCode.CONFLICT, message, details);

export const tooManyRequests = (
  message = 'Too many requests, please try again later',
  details?: unknown,
) => new AppError(429, ErrorCode.TOO_MANY_REQUESTS, message, details);
