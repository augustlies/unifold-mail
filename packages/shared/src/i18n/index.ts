// Shared bilingual dictionaries and locale resolution for Web and Expo.
// Intentionally free of any runtime dependency on i18next; `resources` is
// shaped so callers can pass it straight into `i18next.init({ resources })`.
import enUS from './en-US.json';
import zhCN from './zh-CN.json';

export const SUPPORTED_LOCALES = ['zh-CN', 'en-US'] as const;

export type Locale = (typeof SUPPORTED_LOCALES)[number];

export type LocalePreference = 'system' | Locale;

export const LOCALE_PREFERENCES = ['system', ...SUPPORTED_LOCALES] as const;

export type TranslationCatalog = typeof zhCN;

export const resources = {
  'zh-CN': { translation: zhCN },
  'en-US': { translation: enUS },
} as const;

export { enUS, zhCN };

/** Runtime type guard for persisted or server-supplied locale preferences. */
export function isLocalePreference(value: unknown): value is LocalePreference {
  return value === 'system' || value === 'zh-CN' || value === 'en-US';
}

/**
 * Resolves a concrete UI locale from the user's preference and browser
 * `navigator.languages` list:
 * - Explicit `'zh-CN'` / `'en-US'` wins as-is.
 * - `'system'` inspects the first non-empty browser language tag:
 *   `zh*` (case-insensitive) -> `'zh-CN'`, any other tag -> `'en-US'`,
 *   and an empty list -> `'zh-CN'`.
 */
export function resolveLocale(
  pref: LocalePreference,
  languages: readonly string[],
): Locale {
  if (pref === 'zh-CN' || pref === 'en-US') {
    return pref;
  }
  for (const raw of languages) {
    const tag = raw.trim().toLowerCase();
    if (!tag) continue;
    return tag.startsWith('zh') ? 'zh-CN' : 'en-US';
  }
  return 'zh-CN';
}
