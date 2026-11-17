import type { UnifoldClient } from '@unifold/shared'
import { useQuery } from '@tanstack/react-query'
import { t, useLocale } from '../../appI18n'
import type { NotificationPermissionState } from '../../hooks/useNewMailNotifications'
import { TOKENS_KEY } from '../../pages/AgentTokensPage'
import { AI_SETTINGS_QUERY_KEY } from '../AISettingsPanel'
import { PENDING_APPROVAL_COUNT_KEY, PENDING_APPROVAL_COUNT_LIMIT } from '../PendingApprovals'
import { SENDER_RULES_QUERY_KEY } from '../SenderRulesPanel'
import type { SettingsRowId } from '../SecuritySettingsTabs'

const NOTIFY_VALUE_KEYS: Record<NotificationPermissionState, string> = {
  granted: 'settingsList.values.notifyOn',
  default: 'settingsList.values.notifyOff',
  denied: 'settingsList.values.notifyDenied',
  unsupported: 'settingsList.values.notifyUnsupported',
}

/**
 * 各行右侧的当前值。只用现有接口，且与对应面板共用 react-query key（打开对话框不重复请求；
 * 待审批计数与 App 外壳的角标共用缓存）。审计日志不在页面加载时请求。
 * 登录设备数与两步验证状态没有现成的读取接口，不显示值。
 */
export function useSettingsRowValues(
  client: UnifoldClient,
  username: string | null,
  permission: NotificationPermissionState | undefined,
): Partial<Record<SettingsRowId, string>> {
  const locale = useLocale()
  const accounts = useQuery({ queryKey: ['accounts'], queryFn: () => client.listAccounts(), staleTime: 15_000 })
  const ai = useQuery({ queryKey: AI_SETTINGS_QUERY_KEY, queryFn: () => client.getAISettings() })
  const rules = useQuery({ queryKey: SENDER_RULES_QUERY_KEY, queryFn: () => client.listSenderRules() })
  const tokens = useQuery({ queryKey: TOKENS_KEY, queryFn: () => client.listAgentTokens() })
  const pending = useQuery({
    queryKey: PENDING_APPROVAL_COUNT_KEY,
    queryFn: () => client.listApprovals({ status: 'pending', limit: PENDING_APPROVAL_COUNT_LIMIT }),
  })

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
  if (Array.isArray(rules.data)) values.senderRules = t('settingsList.values.ruleCount', { count: rules.data.length })
  if (tokens.data?.tokens) {
    const active = tokens.data.tokens.filter((token) => !token.revoked_at).length
    values.tokens = t('settingsList.values.tokenCount', { count: active })
  }
  if (pending.data?.approvals) {
    const count = pending.data.approvals.length
    values.approvals = count === 0
      ? t('settingsList.values.noPending')
      : t(count >= PENDING_APPROVAL_COUNT_LIMIT ? 'settingsList.values.pendingMany' : 'settingsList.values.pendingCount', { count })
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
