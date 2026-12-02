import { t } from '../appI18n'

/**
 * 把展示用的列表拼成一行：中文用顿号「、」，英文用逗号加空格（词典键 `common.listSeparator`）。
 * 收件人、邮箱范围等列表都走这里，不要再手写分隔符。
 */
export function joinDisplayList(items: readonly string[]): string {
  return items.join(t('common.listSeparator'))
}
