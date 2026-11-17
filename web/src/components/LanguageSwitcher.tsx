import { type UnifoldClient } from '@unifold/shared'
import { isLocalePreference, LOCALE_PREFERENCES, type LocalePreference } from '@unifold/shared/i18n'
import { useEffect, useRef, useState } from 'react'
import { getLocalePreference, setLocalePreference, t } from '../appI18n'

export interface LanguageSwitcherProps {
  client?: UnifoldClient
  authenticated?: boolean
  /** 同页出现两个时（顶栏 + 设置页）用不同 id。 */
  id?: string
  /** 设置页行内用：标签只给读屏（行名已在左侧显示）。 */
  hideLabel?: boolean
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
export function LanguageSwitcher({
  client,
  authenticated = true,
  id = 'language-switcher',
  hideLabel = false,
}: LanguageSwitcherProps) {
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
      <label htmlFor={id} className={hideLabel ? 'sr-only' : 'shrink-0 whitespace-nowrap text-sm text-muted-foreground'}>
        {t('language.label')}
      </label>
      <select
        id={id}
        value={preference}
        onChange={(event) => {
          const next = event.target.value
          if (isLocalePreference(next)) change(next)
        }}
        className="min-w-0 rounded-md border border-input bg-card px-2.5 py-1.5 text-sm text-foreground transition-colors duration-150 ease-out hover:bg-muted focus-visible:border-ring focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background disabled:cursor-not-allowed disabled:bg-muted disabled:text-faint [box-shadow:inset_0_1px_2px_0_rgb(var(--porcelain-shadow-rgb)/0.07)]"
      >
        {LOCALE_PREFERENCES.map((value) => (
          <option key={value} value={value}>
            {t(OPTION_LABEL_KEYS[value])}
          </option>
        ))}
      </select>
      {saveFailed ? (
        <span role="alert" className="text-xs font-medium text-destructive">
          {t('language.saveFailed')}
        </span>
      ) : null}
    </div>
  )
}
