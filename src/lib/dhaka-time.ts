/** Days and times as people in Bangladesh see them (UTC+6, no daylight saving time). */
const OFFSET_MS = 6 * 60 * 60 * 1000;
export const DAY_MS = 24 * 60 * 60 * 1000;

/** 2026-12-10T19:00Z → "2026-12-11" */
export const dhakaDate = (at: Date): string =>
  new Date(at.getTime() + OFFSET_MS).toISOString().slice(0, 10);

/** 2026-12-10T09:12Z → "2026-12-10 15:12" */
export const dhakaDateTime = (at: Date): string =>
  new Date(at.getTime() + OFFSET_MS).toISOString().slice(0, 16).replace('T', ' ');

/** The moment a day ("2026-12-11") begins in Bangladesh. */
export const dhakaDayStart = (day: string): Date => new Date(`${day}T00:00:00+06:00`);
