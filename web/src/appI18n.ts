import {
  isLocalePreference,
  resolveLocale,
  resources,
  type Locale,
  type LocalePreference,
} from '@unifold/shared/i18n'
import i18n, { type TOptions } from 'i18next'
import { useSyncExternalStore } from 'react'
import { buildDefaultLocale } from './lib/defaultLocale'

/** localStorage 中保存界面语言偏好的键。 */
export const LOCALE_STORAGE_KEY = 'unifold.locale'

/** 取词：第二个参数用于 `{{变量}}` 插值。 */
export const t = (key: string, options?: TOptions): string => i18n.t(key, options)

function readStoredPreference(): LocalePreference | null {
  try {
    const value = globalThis.localStorage?.getItem(LOCALE_STORAGE_KEY)
    return isLocalePreference(value) ? value : null
  } catch {
    return null
  }
}

function writeStoredPreference(pref: LocalePreference): void {
  try {
    globalThis.localStorage?.setItem(LOCALE_STORAGE_KEY, pref)
  } catch {
    // 存储不可用（隐私模式、配额满等）时只在内存中生效。
  }
}

function browserLanguages(): readonly string[] {
  if (typeof navigator === 'undefined') return []
  if (navigator.languages && navigator.languages.length > 0) return navigator.languages
  return navigator.language ? [navigator.language] : []
}

/** 同步 `<html lang>` 与标签页标题（标题取各语言的 `app.brand`）。 */
function syncDocument(locale: Locale): void {
  if (typeof document === 'undefined') return
  document.documentElement.lang = locale
  document.title = resources[locale].translation.app.brand
}

// 没有保存过偏好时用构建默认语言（VITE_DEFAULT_LOCALE），保存过的偏好永远优先。
let currentPreference: LocalePreference =
  readStoredPreference() ?? buildDefaultLocale(import.meta.env.VITE_DEFAULT_LOCALE)

/** 当前语言偏好（本地保存的值；存储不可用时为内存中的值）。 */
export function getLocalePreference(): LocalePreference {
  return currentPreference
}

/** 保存语言偏好并立即切换界面语言，返回解析后的实际语言。 */
export function setLocalePreference(pref: LocalePreference): Locale {
  currentPreference = pref
  writeStoredPreference(pref)
  const locale = resolveLocale(pref, browserLanguages())
  void i18n.changeLanguage(locale)
  syncDocument(locale)
  return locale
}

function subscribeLanguage(onChange: () => void): () => void {
  i18n.on('languageChanged', onChange)
  return () => i18n.off('languageChanged', onChange)
}

function currentLocale(): Locale {
  return i18n.language === 'en-US' ? 'en-US' : 'zh-CN'
}

/** 订阅 i18next 的 languageChanged，返回当前界面语言。 */
export function useLocale(): Locale {
  return useSyncExternalStore(subscribeLanguage, currentLocale, currentLocale)
}

// vitest 下固定中文，保证既有中文断言不受运行环境语言影响。
const initialLocale: Locale =
  import.meta.env.MODE === 'test' ? 'zh-CN' : resolveLocale(currentPreference, browserLanguages())

void i18n.init({
  initAsync: false, lng: initialLocale, fallbackLng: 'zh-CN', supportedLngs: ['zh-CN', 'en-US'],
  interpolation: { escapeValue: false }, resources,
})
syncDocument(initialLocale)
