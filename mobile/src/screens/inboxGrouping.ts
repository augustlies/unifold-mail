import type { MessageSummary } from '@unifold/shared';
import { t, type MobileTranslationKey } from '../i18n/mobileI18n';

export type InboxListItem = { type: 'header'; key: string; labelKey: MobileTranslationKey }
  | { type: 'message'; key: string; message: MessageSummary };

function dateOf(value: number): Date { return new Date(value > 1e11 ? value : value * 1000); }
// UTC 日序号只用于比较本地年月日，避免夏令时使日长不等于 24 小时。
function calendarDay(date: Date): number { return Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()) / 86400000; }

export function groupMessagesByDate(messages: MessageSummary[], now = Date.now()): InboxListItem[] {
  const buckets: MessageSummary[][] = [[], [], [], []];
  const today = calendarDay(new Date(now));
  for (const message of messages) {
    const age = today - calendarDay(dateOf(message.received_at));
    buckets[age <= 0 ? 0 : age === 1 ? 1 : age < 7 ? 2 : 3]!.push(message);
  }
  const keys = ['today', 'yesterday', 'thisWeek', 'earlier'];
  const labels: MobileTranslationKey[] = ['mail.list.groupToday', 'mail.list.groupYesterday', 'mail.list.groupThisWeek', 'mail.list.groupEarlier'];
  return buckets.flatMap<InboxListItem>((bucket, index) => bucket.length ? [
    { type: 'header', key: keys[index]!, labelKey: labels[index]! },
    ...bucket.map((message): InboxListItem => ({ type: 'message', key: message.id, message })),
  ] : []);
}

export function formatCompactMessageTime(value: number, now = Date.now()): string {
  const at = dateOf(value); const current = new Date(now);
  const age = calendarDay(current) - calendarDay(at);
  if (age === 0) return `${String(at.getHours()).padStart(2, '0')}:${String(at.getMinutes()).padStart(2, '0')}`;
  if (age === 1) return t('mail.list.yesterday');
  return `${at.getFullYear() === current.getFullYear() ? '' : `${at.getFullYear()}/`}${at.getMonth() + 1}/${at.getDate()}`;
}
