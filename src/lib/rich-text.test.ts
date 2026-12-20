import { describe, expect, it } from 'vitest';

import { cleanRichText, showRichText } from './rich-text.js';

describe('cleanRichText', () => {
  it('keeps what the editor can make', () => {
    const html =
      '<h3>কেন?</h3><p><strong>ক</strong> <em>খ</em> <u>গ</u><br /></p><ul><li>১</li></ul><ol><li>2</li></ol>';
    expect(cleanRichText(html)).toBe(html);
    expect(cleanRichText('<div><b>a</b><i>b</i></div>')).toBe(
      '<p><strong>a</strong><em>b</em></p>',
    );
  });

  it.each([
    ['<p>a<script>alert(1)</script></p>', '<p>a</p>'],
    ['<p onclick="x()" style="color:red" class="c">a</p>', '<p>a</p>'],
    ['<a href="javascript:alert(1)">a</a>', '<a>a</a>'],
    ['<a href="JaVa&#115;cript:alert(1)">a</a>', '<a>a</a>'],
    ['<a href="//evil.com">a</a>', '<a>a</a>'],
    ['<p>a</p><iframe src="https://x.com"></iframe><style>p{}</style><svg onload=x>', '<p>a</p>'],
    ['<p>a<img src=x onerror=alert(1)></p>', '<p>a</p>'],
    ['<p>a<img src="https://evil.com/uploads/products/a.jpg"></p>', '<p>a</p>'],
    ['<p>a<img src="/uploads/products/../../x.jpg"></p>', '<p>a</p>'],
    ['<p>a<img src="data:image/png;base64,AA"></p>', '<p>a</p>'],
    ['<p>1 < 2 & 3</p>', '<p>1 &lt; 2 &amp; 3</p>'],
  ])('%s', (html, clean) => {
    expect(cleanRichText(html)).toBe(clean);
  });

  it('links: other sites open in a new tab, own pages do not', () => {
    expect(cleanRichText('<a href="https://x.com" onclick="x">a</a>')).toBe(
      '<a href="https://x.com" target="_blank" rel="noopener noreferrer">a</a>',
    );
    expect(cleanRichText('<a href="/offers">a</a>')).toBe('<a href="/offers">a</a>');
  });

  it('uploaded images are stored without the domain and shown with it', () => {
    const url = 'http://localhost:4100/uploads/content/2026/12/a.png';
    const stored = cleanRichText(`<p><img src="${url}" alt="Chili" width="9"></p>`);
    expect(stored).toBe('<p><img src="/uploads/content/2026/12/a.png" alt="Chili" /></p>');
    expect(showRichText(stored)).toContain(`src="${url}"`);
    expect(cleanRichText(showRichText(stored) ?? '')).toBe(stored);
  });

  it('nothing to show → null', () => {
    for (const html of ['', '<p></p>', '<p><br></p>', '<p>&nbsp; </p>', '<script>x</script>']) {
      expect(cleanRichText(html)).toBeNull();
    }
    expect(showRichText(null)).toBeNull();
  });
});
