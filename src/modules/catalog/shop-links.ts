import type { Prisma } from '../../generated/prisma/client.js';

type Json = Prisma.JsonValue;
type Page = 'category' | 'product';

/** `/category/old` (also with ?query or #part after it) → `/category/new`; other links stay. */
export function renameLink(page: Page, link: string, from: string, to: string): string {
  const path = `/${page}/${from}`;
  const rest = link.slice(path.length);
  return link.startsWith(path) && /^(?:[?#]|$)/.test(rest) ? `/${page}/${to}${rest}` : link;
}

/** The same for every link, and every home page tile (`categorySlug`), inside a JSON column. */
export function renameInJson(page: Page, value: Json, from: string, to: string): Json {
  if (typeof value === 'string') return renameLink(page, value, from, to);
  if (Array.isArray(value)) return value.map((v) => renameInJson(page, v, from, to));
  if (value === null || typeof value !== 'object') return value;
  return Object.fromEntries(
    Object.entries(value).map(([key, v]) => [
      key,
      page === 'category' && key === 'categorySlug' && v === from
        ? to
        : renameInJson(page, v ?? null, from, to),
    ]),
  );
}

/** Keeps the shop's own links working when a category or product gets a new slug: home page, slides, footer. */
export async function renameShopLinks(
  tx: Pick<Prisma.TransactionClient, 'homeSection' | 'heroSlide' | 'storeInfo'>,
  page: Page,
  from: string,
  to: string,
): Promise<void> {
  const changed = (value: Json) => {
    const next = renameInJson(page, value, from, to);
    return JSON.stringify(next) === JSON.stringify(value) ? null : (next as Prisma.InputJsonValue);
  };
  for (const s of await tx.homeSection.findMany()) {
    const settings = changed(s.settings);
    if (settings) await tx.homeSection.update({ where: { key: s.key }, data: { settings } });
  }
  for (const s of await tx.heroSlide.findMany()) {
    const linkUrl = s.linkUrl === null ? null : renameLink(page, s.linkUrl, from, to);
    if (linkUrl !== s.linkUrl)
      await tx.heroSlide.update({ where: { id: s.id }, data: { linkUrl } });
  }
  for (const s of await tx.storeInfo.findMany()) {
    const footerColumns = changed(s.footerColumns);
    if (footerColumns) await tx.storeInfo.update({ where: { id: s.id }, data: { footerColumns } });
  }
}
