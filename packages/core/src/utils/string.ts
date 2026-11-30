/**
 * Escape special regex characters in a string.
 *
 * @param str The string to escape
 * @returns The escaped string safe for use in regex patterns
 */
export function escapeRegExp(str: string): string {
  return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

const HTML_ESCAPES: Record<string, string> = {
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  "'": '&#39;',
};

/**
 * Escape the characters that are special in HTML.
 *
 * @param str The text to escape
 * @returns The text safe to insert into HTML
 */
export function escapeHtml(str: string): string {
  return str.replace(/[&<>"']/g, (char) => HTML_ESCAPES[char]);
}
