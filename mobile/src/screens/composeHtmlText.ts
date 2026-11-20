import { parseDocument } from 'htmlparser2';

import { sanitizeEmailHtml } from '../security/sanitizeEmailHtml';

interface HtmlNode { type: string; name?: string; data?: string; children?: HtmlNode[] }
const BLOCKS = new Set(['p', 'div', 'br', 'li', 'tr', 'blockquote', 'h1', 'h2', 'h3', 'h4']);

/** Extract readable text only after the same allowlist sanitizer used by the mail reader. */
export function sanitizedHtmlText(source: string): string {
  const safe = sanitizeEmailHtml(source).html;
  const root = parseDocument(safe, { decodeEntities: true }) as unknown as HtmlNode;
  const body = root.children?.find((node) => node.name === 'html')?.children?.find((node) => node.name === 'body');
  const walk = (nodes: HtmlNode[] = []): string => nodes.filter((node) => node.name !== 'script').map((node) => {
    if (node.type === 'text') return node.data ?? '';
    const content = walk(node.children);
    return BLOCKS.has(node.name ?? '') ? `\n${content}\n` : content;
  }).join('');
  return walk(body?.children).replace(/[ \t]+/g, ' ').replace(/\n\s*\n+/g, '\n\n').trim();
}
