import type { UnifoldClient } from '@unifold/shared'
import { useQuery } from '@tanstack/react-query'
import { t, useLocale } from '../../appI18n'
import type { NotificationPermissionState } from '../../hooks/useNewMailNotifications'
import { AI_SETTINGS_QUERY_KEY } from '../AISettingsPanel'
import type { SettingsRowId } from '../SecuritySettingsTabs'

const NOTIFY_VALUE_KEYS: Record<NotificationPermissionState, string> = {
  granted: 'settingsList.values.notifyOn',
  default: 'settingsList.values.notifyOff',
  denied: 'settingsList.values.notifyDenied',
  unsupported: 'settingsList.values.notifyUnsupported',
}

/**
 * 各行右侧的当前值。只读两份便宜且多半已缓存的数据（邮箱列表、AI 设置）；
 * 令牌、审批、审计这些列表不在页面加载时请求。
 */
export function useSettingsRowValues(
  client: UnifoldClient,
  username: string | null,
  permission: NotificationPermissionState | undefined,
): Partial<Record<SettingsRowId, string>> {
  const locale = useLocale()
  const accounts = useQuery({ queryKey: ['accounts'], queryFn: () => client.listAccounts(), staleTime: 15_000 })
  const ai = useQuery({ queryKey: AI_SETTINGS_QUERY_KEY, queryFn: () => client.getAISettings() })

  const values: Partial<Record<SettingsRowId, string>> = {
    translateTarget: t('settingsList.values.followUi', {
      language: t(locale === 'zh-CN' ? 'language.zhCN' : 'language.enUS'),
    }),
  }
  if (username) values.username = username
  if (permission) values.notifications = t(NOTIFY_VALUE_KEYS[permission])
  if (accounts.data) {
    const count = accounts.data.total ?? accounts.data.accounts?.length ?? 0
    values.mailboxes = t('settingsList.values.mailboxCount', { count })
  }
  if (ai.data?.classify && ai.data.translate) {
    const { classify, translate, classify_enabled: enabled } = ai.data
    values.translateModel = translate.configured
      ? translate.model || translate.provider
      : t('settingsList.values.notConfigured')
    values.aiClassify = classify.configured
      ? t(enabled ? 'settingsList.values.classifyOn' : 'settingsList.values.classifyOff', {
          model: classify.model || classify.provider,
        })
      : t('settingsList.values.notConfigured')
  }
  return values
}
