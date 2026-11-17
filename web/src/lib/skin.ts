/**
 * Kiroween 皮肤开关（KW-01）：皮肤与外观（`.light` / `.dark`）正交，落在 `<html data-theme>` 上。
 * - 未加属性 = 默认白瓷；`data-theme="kiroween"` = 万圣节皮肤（令牌见 `styles/kiroween.css`）。
 * - 用户选择存 localStorage `unifold.web.skin`（`porcelain` / `kiroween`），永远优先于构建默认值。
 * - 没存过时用构建期 `VITE_DEFAULT_SKIN`（`''` 或 `kiroween`），其他值一律按白瓷。
 * 首帧前的同款判定写在 `web/vite.config.ts` 的内联脚本里，两边规则必须一致。
 */
import { useSyncExternalStore } from 'react'

export type Skin = 'porcelain' | 'kiroween'

export const SKIN_STORAGE_KEY = 'unifold.web.skin'
export const SKIN_ATTRIBUTE = 'data-theme'

/** 把任意值收成合法皮肤；不认识的值返回 null。 */
export function normalizeSkin(value: unknown): Skin | null {
  return value === 'porcelain' || value === 'kiroween' ? value : null
}

/** 构建默认皮肤：只认 `VITE_DEFAULT_SKIN=kiroween`，未设、空串或其他值都是白瓷。 */
export function defaultSkin(): Skin {
  return import.meta.env.VITE_DEFAULT_SKIN === 'kiroween' ? 'kiroween' : 'porcelain'
}

/** 读皮肤：存储值优先，没有或存储不可用时回落构建默认值。 */
export function readSkin(): Skin {
  try {
    const stored = normalizeSkin(window.localStorage.getItem(SKIN_STORAGE_KEY))
    if (stored) return stored
  } catch {
    // 存储不可用时按构建默认值
  }
  return defaultSkin()
}

/** 只把皮肤落到 `<html>` 属性上，不写存储（启动时与首帧脚本对齐用）。 */
export function setSkinAttribute(skin: Skin): void {
  const root = document.documentElement
  if (skin === 'kiroween') root.setAttribute(SKIN_ATTRIBUTE, 'kiroween')
  else root.removeAttribute(SKIN_ATTRIBUTE)
}

/** 用户选皮肤：立即切换并写回存储（显式存 `porcelain`，这样它也能压过构建默认值）。 */
export function applySkin(skin: Skin): void {
  setSkinAttribute(skin)
  try {
    window.localStorage.setItem(SKIN_STORAGE_KEY, skin)
  } catch {
    // 存储不可用时只切换当前会话
  }
}

function currentSkin(): Skin {
  return document.documentElement.getAttribute(SKIN_ATTRIBUTE) === 'kiroween' ? 'kiroween' : 'porcelain'
}

function subscribe(onChange: () => void): () => void {
  if (typeof MutationObserver === 'undefined') return () => {}
  const observer = new MutationObserver(onChange)
  observer.observe(document.documentElement, { attributes: true, attributeFilter: [SKIN_ATTRIBUTE] })
  return () => observer.disconnect()
}

/** 当前生效的皮肤（跟着 `<html data-theme>` 变化重新渲染，装饰组件与皮肤选择器共用）。 */
export function useSkin(): Skin {
  return useSyncExternalStore(subscribe, currentSkin, () => 'porcelain')
}
