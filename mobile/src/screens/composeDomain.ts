import type { MessageDetail } from '@unifold/shared';
import { t } from '../i18n/mobileI18n';
import { sanitizedHtmlText } from './composeHtmlText';

export type ComposeMode = 'new' | 'reply' | 'replyAll' | 'forward';

export const prefixed = (subject: string, prefix: 'Re' | 'Fwd') =>
  (prefix === 'Re' ? /^re\s*:/i : /^fwd?\s*:/i).test(subject.trim()) ? subject.trim() : `${prefix}: ${subject.trim()}`;

export const addresses = (json: string): string[] => {
  try {
    const list = JSON.parse(json) as { address?: string }[];
    return Array.isArray(list) ? list.map((item) => item.address ?? '').filter(Boolean) : [];
  } catch { return []; }
};

export const unique = (list: string[]): string[] => {
  const seen = new Set<string>();
  return list.filter((address) => {
    const key = address.trim().toLowerCase();
    if (!key || seen.has(key)) return false;
    seen.add(key);
    return true;
  });
};

export const validAddress = (value: string): boolean => /^[^\s@,;]+@[^\s@,;]+\.[^\s@,;]+$/.test(value.trim());
export const parseAddresses = (json: string): string[] => addresses(json);

const pad = (value: number) => String(value).padStart(2, '0');
const stamp = (value: number) => {
  if (!value) return '';
  const date = new Date(value > 1e11 ? value : value * 1000);
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
};

export function quoted(detail: MessageDetail): string {
  const message = detail.message;
  const sender = message.from_name ? `${message.from_name} <${message.from_address}>` : message.from_address;
  const plain = detail.body_plain || sanitizedHtmlText(detail.body_html || '');
  return [
    t('mobile.compose.quoteHeader'), `${t('compose.from')}: ${sender}`,
    `${t('mobile.compose.quoteDate')}: ${stamp(message.sent_at || message.received_at)}`,
    `${t('compose.subject')}: ${message.subject}`, '', plain,
  ].join('\n');
}
