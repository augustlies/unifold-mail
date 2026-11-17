/**
 * 归一（Unifold）安卓端时间格式化（M9-FIX2）。
 *
 * 安卓 Hermes 的 `Intl` 只有 en-US 数据：`toLocaleString(undefined, …)` 在中文界面下会落成
 * `11/17/2026, 03:38`（美式顺序 + 24 小时制混搭）。所以这里不依赖 `Intl`，按当前界面语言
 * 手工拼：中文 `2026/11/17 11:38`、英文 `11/17/2026, 11:38 AM`；同一年省略年份
 * （`11/17 11:38` / `11/17, 11:38 AM`），列表里更短。时区一律用设备本地时区
 * （`Date#getHours` 等取的就是本地时间），与系统时钟一致。
 */
import { currentMobileLocale } from './mobileI18n';

/** 两位补零：`7` → `07`。 */
function pad(value: number): string {
  return String(value).padStart(2, '0');
}

export interface DateTimeOptions {
  /** 「今年」的基准时间戳（默认 `Date.now()`）：与它同年就省略年份，便于测试固定时钟。 */
  now?: number;
}

/**
 * 毫秒时间戳 → 当前界面语言的本地时间文案。
 * 非法值或 `<= 0`（后端用 0 表示「从未 / 永不过期」）返回空串，由调用方换成自己的文案。
 */
export function formatDateTime(ms: number, options: DateTimeOptions = {}): string {
  if (!Number.isFinite(ms) || ms <= 0) return '';
  const date = new Date(ms);
  const now = new Date(options.now ?? Date.now());
  const sameYear = date.getFullYear() === now.getFullYear();
  const month = pad(date.getMonth() + 1);
  const day = pad(date.getDate());
  const minute = pad(date.getMinutes());
  const hour = date.getHours();
  if (currentMobileLocale() === 'en-US') {
    // 英文按 en-US 习惯：月/日/年 + 12 小时制 + AM/PM（0 点与 12 点都显示 12）。
    const hour12 = hour % 12 === 0 ? 12 : hour % 12;
    const suffix = hour < 12 ? 'AM' : 'PM';
    const stamp = `${month}/${day}${sameYear ? '' : `/${date.getFullYear()}`}, ${hour12}:${minute} ${suffix}`;
    return stamp;
  }
  // 中文：年/月/日 + 24 小时制，同年省略年份。
  return `${sameYear ? '' : `${date.getFullYear()}/`}${month}/${day} ${pad(hour)}:${minute}`;
}
