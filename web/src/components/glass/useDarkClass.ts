/**
 * 深浅色对接（GL-01）：本项目深色是 `<html class="dark">`（`<html data-theme>` 被皮肤占用），
 * 而 Glisse 按祖先的 `[data-theme="dark"|"light"]` 判深浅。这里观察 `<html>` 的 class 变化，
 * 让玻璃底层的包装元素跟着 `.dark` 换 `data-theme`（ThemePicker 与系统跟随最终都落在这个类上）。
 */
import { useSyncExternalStore } from 'react'

function htmlIsDark(): boolean {
  return document.documentElement.classList.contains('dark')
}

function subscribe(onChange: () => void): () => void {
  if (typeof MutationObserver === 'undefined') return () => {}
  const observer = new MutationObserver(onChange)
  observer.observe(document.documentElement, { attributes: true, attributeFilter: ['class'] })
  return () => observer.disconnect()
}

/** `<html>` 当前是否带 `.dark`（随类名变化重新渲染）。 */
export function useDarkClass(): boolean {
  return useSyncExternalStore(subscribe, htmlIsDark, () => false)
}
