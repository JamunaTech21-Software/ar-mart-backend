import { z } from 'zod';

/** Bangladeshi mobile numbers: 01[3-9] + 8 digits. */
const LOCAL = /^01[3-9]\d{8}$/;

/**
 * "+880 1712-345678", "8801712345678", "01712345678" → "01712345678"; anything else → null.
 * Stored and compared in this local form; shown as +88 01712345678.
 */
export function normalizePhone(input: string): string | null {
  let digits = input.replace(/[\s\-().]/g, '');
  if (digits.startsWith('+')) digits = digits.slice(1);
  if (!/^\d+$/.test(digits)) return null;
  if (digits.startsWith('880')) digits = digits.slice(2);
  return LOCAL.test(digits) ? digits : null;
}

export const PhoneSchema = z
  .string()
  .max(20)
  .transform((value, ctx) => {
    const phone = normalizePhone(value);
    if (phone === null) {
      ctx.addIssue({
        code: 'custom',
        message: 'Enter a Bangladeshi mobile number, e.g. 01712345678',
      });
      return z.NEVER;
    }
    return phone;
  })
  .meta({ example: '01712345678', description: 'Bangladeshi mobile number (01XXXXXXXXX, +8801…)' });
