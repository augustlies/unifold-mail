import type { Locale } from '@unifold/shared/i18n'

/**
 * 构建默认界面语言（演示部署用）：只认 `VITE_DEFAULT_LOCALE=en-US`，
 * 未设、空串或其他值都是 zh-CN（owner 的实例行为不变）。
 * 用户保存过的语言偏好永远优先（见 web/src/appI18n.ts）。
 * 首帧前的同款判定写在 `web/vite.config.ts` 的内联脚本里，两边规则必须一致。
 */
export function buildDefaultLocale(value: unknown): Locale {
  return value === 'en-US' ? 'en-US' : 'zh-CN'
}
