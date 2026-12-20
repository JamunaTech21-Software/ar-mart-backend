import sanitizeHtml from 'sanitize-html';

import { config } from '../config/env.js';

const UPLOADED = /^\/uploads\/(?:products|content)\/[\w./-]+\.(?:jpg|png|webp)$/;
const ownImages = () => `${config.publicUrl}/uploads/`;

/**
 * Cleans text from the editor (PDF 16) before it is stored: only paragraphs, small headings, bold,
 * italic, underline, lists, links and uploaded images stay. Everything else (scripts, styles,
 * events, classes, pictures of other sites) goes. Returns null when nothing is left.
 * Image addresses are stored without the domain, so they survive a move to another one.
 */
export function cleanRichText(html: string): string | null {
  const clean = sanitizeHtml(html, {
    allowedTags: ['p', 'br', 'h3', 'strong', 'em', 'u', 'ul', 'ol', 'li', 'a', 'img'],
    allowedAttributes: { a: ['href', 'target', 'rel'], img: ['src', 'alt'] },
    allowedSchemes: ['http', 'https', 'mailto', 'tel'],
    allowProtocolRelative: false,
    transformTags: {
      b: 'strong',
      i: 'em',
      div: 'p',
      h1: 'h3',
      h2: 'h3',
      h4: 'h3',
      a: (tagName, { href = '' }) => {
        const attribs: Record<string, string> = { href };
        if (/^https?:/i.test(href)) {
          attribs.target = '_blank';
          attribs.rel = 'noopener noreferrer';
        }
        return { tagName, attribs };
      },
      img: (tagName, { src = '', alt = '' }) => ({
        tagName,
        attribs: {
          src: src.startsWith(ownImages()) ? src.slice(config.publicUrl.length) : src,
          alt,
        },
      }),
    },
    exclusiveFilter: ({ tag, attribs }) =>
      tag === 'img' && (!UPLOADED.test(attribs.src ?? '') || (attribs.src ?? '').includes('..')),
  }).trim();
  const hasContent =
    clean.includes('<img') ||
    sanitizeHtml(clean, { allowedTags: [] })
      .replace(/&nbsp;|\s/g, '')
      .trim() !== '';
  return hasContent ? clean : null;
}

/** Stored text → text for the browser, with full image addresses. */
export const showRichText = (html: string | null): string | null =>
  html?.replaceAll('src="/uploads/', `src="${ownImages()}`) ?? null;
