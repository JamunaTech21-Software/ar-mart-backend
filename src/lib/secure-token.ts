import { createHmac, randomBytes, randomInt } from 'node:crypto';

/** Random URL-safe token (256 bits) for cookies and reset links. */
export const randomToken = (): string => randomBytes(32).toString('base64url');

/** 6-digit numeric code, uniformly random, may start with 0. */
export const randomOtp = (): string => randomInt(0, 1_000_000).toString().padStart(6, '0');

/** Keyed hash for storing tokens and codes: a database leak does not reveal usable values. */
export const keyedHash = (key: string, value: string): string =>
  createHmac('sha256', key).update(value).digest('hex');
