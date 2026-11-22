import type { MessageSummary } from '@unifold/shared';
import { setMobileLocale } from '../i18n/mobileI18n';
import { formatCompactMessageTime, groupMessagesByDate } from './inboxGrouping';

const now = new Date(2026, 0, 5, 12).getTime();
const message = (id: string, date: Date): MessageSummary => ({ id, received_at: date.getTime() } as MessageSummary);
beforeEach(() => setMobileLocale('zh-CN'));

it('按本地日历分组；跨年仍可属于本周；保留组内顺序', () => {
  const rows = [
    message('older', new Date(2025, 11, 20)),
    message('today', new Date(2026, 0, 5, 9, 42)),
    message('week', new Date(2025, 11, 31)),
    message('yesterday', new Date(2026, 0, 4, 23, 59)),
    message('today2', new Date(2026, 0, 5)),
  ];
  expect(groupMessagesByDate(rows, now).map((row) => row.key)).toEqual([
    'today', 'today', 'today2', 'yesterday', 'yesterday', 'thisWeek', 'week', 'earlier', 'older',
  ]);
  expect(groupMessagesByDate([], now)).toEqual([]);
});
it('7 天边界与秒时间戳', () => {
  const rows = [message('six', new Date(2025, 11, 30)), message('seven', new Date(2025, 11, 29))];
  rows[0]!.received_at /= 1000;
  expect(groupMessagesByDate(rows, now).filter((row) => row.type === 'header').map((row) => row.key)).toEqual(['thisWeek', 'earlier']);
});
it('今天 HH:mm、昨天、本年与跨年日期，兼容秒与毫秒', () => {
  expect(formatCompactMessageTime(new Date(2026, 0, 5, 9, 42).getTime(), now)).toBe('09:42');
  expect(formatCompactMessageTime(new Date(2026, 0, 4, 23, 59).getTime() / 1000, now)).toBe('昨天');
  expect(formatCompactMessageTime(new Date(2026, 0, 2).getTime(), now)).toBe('1/2');
  expect(formatCompactMessageTime(new Date(2025, 11, 31).getTime(), now)).toBe('2025/12/31');
  setMobileLocale('en-US');
  expect(formatCompactMessageTime(new Date(2026, 0, 4).getTime(), now)).toBe('Yesterday');
});
it('午夜前后按日期分界，而非过去 24 小时', () => {
  const midnight = new Date(2026, 5, 2, 0, 1).getTime();
  expect(formatCompactMessageTime(new Date(2026, 5, 1, 23, 59).getTime(), midnight)).toBe('昨天');
});
