/** Helpers shared by the sample-data seed steps. */

/** Taka to poisha (money is stored in poisha): tk(180) → 18000. */
export const tk = (taka: number): number => Math.round(taka * 100);

const BN_DIGITS = ['০', '১', '২', '৩', '৪', '৫', '৬', '৭', '৮', '৯'];
/** 250 → "২৫০" */
export const bnDigits = (value: number | string): string =>
  String(value).replace(/\d/g, (d) => BN_DIGITS[Number(d)] ?? d);

/** Variant chip labels for a weight in grams: 250 → 250g / ২৫০ গ্রাম, 1000 → 1kg / ১ কেজি. */
export function weightLabels(grams: number): { labelEn: string; labelBn: string } {
  if (grams >= 1000 && grams % 1000 === 0) {
    const kg = grams / 1000;
    return { labelEn: `${String(kg)}kg`, labelBn: `${bnDigits(kg)} কেজি` };
  }
  return { labelEn: `${String(grams)}g`, labelBn: `${bnDigits(grams)} গ্রাম` };
}

/** Volume labels: 500 → 500ml / ৫০০ মিলি, 1000 → 1L / ১ লিটার. */
export function volumeLabels(ml: number): { labelEn: string; labelBn: string } {
  if (ml >= 1000 && ml % 1000 === 0) {
    const l = ml / 1000;
    return { labelEn: `${String(l)}L`, labelBn: `${bnDigits(l)} লিটার` };
  }
  return { labelEn: `${String(ml)}ml`, labelBn: `${bnDigits(ml)} মিলি` };
}

/** Small deterministic random generator, so sample data is the same on every machine. */
export function seededRandom(seed: number): () => number {
  let state = seed >>> 0 || 1;
  return () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 2 ** 32;
  };
}

export const DAY_MS = 24 * 60 * 60 * 1000;
