import { type UnifoldClient } from '@unifold/shared'
import { isLocalePreference, LOCALE_PREFERENCES, type LocalePreference } from '@unifold/shared/i18n'
import { useEffect, useRef, useState } from 'react'
import { getLocalePreference, setLocalePreference, t } from '../appI18n'

export interface LanguageSwitcherProps {
  client?: UnifoldClient
  authenticated?: boolean
}

/** 三个选项的文案 key；「简体中文」「English」在任何语言下都显示原文。 */
const OPTION_LABEL_KEYS: Record<LocalePreference, string> = {
  system: 'language.system',
  'zh-CN': 'language.zhCN',
  'en-US': 'language.enUS',
}

/**
 * 界面语言下拉框：挂载后以服务端偏好为准，切换时先本地生效再写回用户设置。
 * 保存失败只提示，不回滚已切换的语言（本地偏好仍可用）。
 */
export function LanguageSwitcher({ client, authenticated = true }: LanguageSwitcherProps) {
  const canSync = Boolean(client && authenticated)
  const [preference, setPreference] = useState<LocalePreference>(getLocalePreference)
  const [saveFailed, setSaveFailed] = useState(false)
  /** 用户已手动切换过就不再让服务端结果覆盖，避免慢响应把选择弹回去。 */
  const touched = useRef(false)

  useEffect(() => {
    if (!canSync || !client) return
    let alive = true
    client
      .getPreferences()
      .then((remote) => {
        if (!alive || touched.current || !isLocalePreference(remote.locale)) return
        if (remote.locale === getLocalePreference()) return
        setPreference(remote.locale)
        setLocalePreference(remote.locale)
      })
      .catch(() => {
        // 读不到服务端偏好时沿用本地值，不打扰用户。
      })
    return () => {
      alive = false
    }
  }, [canSync, client])

  const change = (next: LocalePreference) => {
    touched.current = true
    setPreference(next)
    setSaveFailed(false)
    setLocalePreference(next)
    if (canSync && client) {
      client.updatePreferences({ locale: next }).catch(() => setSaveFailed(true))
    }
  }

  return (
    <div className="flex flex-wrap items-center gap-2">
      <label htmlFor="language-switcher" className="shrink-0 whitespace-nowrap text-sm text-muted-foreground">
        {t('language.label')}
      </label>
      <select
        id="language-switcher"
        value={preference}
        onChange={(event) => {
          const next = event.target.value
          if (isLocalePreference(next)) change(next)
        }}
        className="min-w-0 rounded-lg border border-input bg-card px-2 py-1.5 text-sm text-foreground shadow-sm transition hover:bg-muted"
      >
        {LOCALE_PREFERENCES.map((value) => (
          <option key={value} value={value}>
            {t(OPTION_LABEL_KEYS[value])}
          </option>
        ))}
      </select>
      {saveFailed ? (
        <span role="alert" className="text-xs font-medium text-red-600">
          {t('language.saveFailed')}
        </span>
      ) : null}
    </div>
  )
}
