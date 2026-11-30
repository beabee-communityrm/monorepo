// @vitest-environment jsdom
import { sanitizeHtml, sanitizeHtmlStandard } from '@beabee/vue';

import { describe, expect, it } from 'vitest';

const unsafe =
  '<p>Hi</p><script>alert(1)</script><img src="x.png" onerror="alert(1)"><iframe src="https://example.com"></iframe>';

describe.each([
  ['sanitizeHtml', sanitizeHtml],
  ['sanitizeHtmlStandard', sanitizeHtmlStandard],
])('%s', (_, sanitize) => {
  it('removes scripts, event handlers and iframes', () => {
    const html = sanitize(unsafe);
    expect(html).not.toContain('<script');
    expect(html).not.toContain('onerror');
    expect(html).not.toContain('<iframe');
  });

  it('keeps ordinary formatting', () => {
    const html =
      '<h3>Title</h3><p><strong>bold</strong> <em>italic</em> <u>under</u> <s>strike</s></p><ul><li>one</li></ul><ol><li>two</li></ol><p><a href="https://example.com" target="_blank" rel="noopener noreferrer nofollow">link</a></p>';
    expect(sanitize(html)).toBe(html);
  });
});

describe('sanitizeHtmlStandard', () => {
  it('keeps images', () => {
    const html = '<p><img src="https://example.com/x.png" alt="x"></p>';
    expect(sanitizeHtmlStandard(html)).toBe(html);
  });
});
