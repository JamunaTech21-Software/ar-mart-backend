const UNITS: Record<string, number> = { s: 1000, m: 60_000, h: 3_600_000, d: 86_400_000 };

/** "15m", "30d", "3600s", "12h" → milliseconds. Throws on anything else (checked at start-up). */
export function durationMs(value: string): number {
  const match = /^(\d+)\s*([smhd])$/.exec(value.trim());
  if (!match?.[1] || !match[2]) throw new Error(`Invalid duration "${value}" (use e.g. 15m, 30d)`);
  const unit = UNITS[match[2]];
  if (unit === undefined) throw new Error(`Invalid duration "${value}"`);
  return Number(match[1]) * unit;
}
