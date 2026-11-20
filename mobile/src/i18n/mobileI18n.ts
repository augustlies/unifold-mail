/**
 * 归一（Unifold）安卓端 i18n：直接复用 `@unifold/shared/i18n` 的中英双语词典。
 *
 * 启动时按系统语言（Hermes 的 `Intl` 反映安卓「系统语言」设置）解析出界面语言，
 * 交给 i18next；导出的 `t` 的键名由词典类型约束，写错键名编译期就报错。
 * 词典里没有的文案一律不许在界面里硬编码（中英必须同时存在）。
 */
import i18n, { type TOptions } from 'i18next';
import { initReactI18next } from 'react-i18next';

import {
  SUPPORTED_LOCALES,
  resources,
  resolveLocale,
  type Locale,
  type LocalePreference,
  type TranslationCatalog,
} from '@unifold/shared/i18n';

/** 把嵌套词典展开成 `a.b.c` 形式的键联合。 */
type Leaves<T, P extends string = ''> = {
  [K in keyof T & string]: T[K] extends Record<string, unknown>
    ? Leaves<T[K], P extends '' ? K : `${P}.${K}`>
    : P extends '' ? K : `${P}.${K}`;
}[keyof T & string];

/** 词典里存在的全部文案键。 */
export type MobileTranslationKey = Leaves<TranslationCatalog>;

/** 系统语言列表：取 Hermes `Intl` 解析出的 locale，取不到就当空列表。 */
function systemLanguages(): string[] {
  try {
    const tag = new Intl.DateTimeFormat().resolvedOptions().locale;
    return tag ? [tag] : [];
  } catch {
    return [];
  }
}

let current: Locale = resolveLocale('system', systemLanguages());

i18n.use(initReactI18next).init({
  resources,
  lng: current,
  fallbackLng: 'zh-CN',
  supportedLngs: [...SUPPORTED_LOCALES],
  // 词典是同步资源：关掉异步初始化，首次渲染就能取到译文。
  initAsync: false,
  interpolation: { escapeValue: false },
  returnNull: false,
});

/** i18next 实例（后续卡接语言切换与 `<html lang>` 等价物时用）。 */
export const mobileI18n = i18n;

/** 取词：键名受词典约束，插值用 i18next 的 `{{name}}` 语法。 */
export function t(key: MobileTranslationKey, options?: TOptions): string {
  return options ? (i18n.t(key, options) as string) : (i18n.t(key) as string);
}

/** 当前界面语言。 */
export function currentMobileLocale(): Locale {
  return current;
}

/** 切换界面语言（`system` 按系统语言解析），返回解析后的语言。 */
export function setMobileLocale(preference: LocalePreference): Locale {
  current = resolveLocale(preference, systemLanguages());
  if (i18n.language !== current) void i18n.changeLanguage(current);
  return current;
}
