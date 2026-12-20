/** Lower-case words joined by single hyphens, e.g. ground-spices. */
export const SLUG_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

/** "Oil & ghee" → "oil-ghee". Empty when the text has no Latin letters or digits (e.g. Bangla). */
export const slugify = (text: string, max = 130): string =>
  text
    .normalize('NFKD')
    .replace(/[\u0300-\u036f'’]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .slice(0, max)
    .replace(/^-+|-+$/g, '');

/** The slug itself, or with -2, -3 … when it is taken. */
export function freeSlug(slug: string, taken: ReadonlySet<string>): string {
  let free = slug;
  for (let n = 2; taken.has(free); n++) free = `${slug}-${String(n)}`;
  return free;
}
