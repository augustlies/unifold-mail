import { useCallback, useState } from 'react'

export const SIDEBAR_COLLAPSED_STORAGE_KEY = 'unifold.web.sidebar.collapsed'

type CollapsedMap = Record<string, boolean>

function readCollapsed(): CollapsedMap {
  try {
    const raw = window.localStorage.getItem(SIDEBAR_COLLAPSED_STORAGE_KEY)
    if (!raw) return {}
    const parsed: unknown = JSON.parse(raw)
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {}
    const result: CollapsedMap = {}
    for (const [key, val] of Object.entries(parsed)) {
      if (val === true) result[key] = true
    }
    return result
  } catch {
    return {}
  }
}

function writeCollapsed(next: CollapsedMap): void {
  try {
    window.localStorage.setItem(SIDEBAR_COLLAPSED_STORAGE_KEY, JSON.stringify(next))
  } catch {
    // 隐私模式或存储不可用时退回内存状态
  }
}

export function useCollapsedSections(): {
  isCollapsed: (id: string) => boolean
  toggle: (id: string) => void
} {
  const [collapsed, setCollapsed] = useState<CollapsedMap>(() => readCollapsed())

  const isCollapsed = useCallback((id: string) => collapsed[id] === true, [collapsed])

  const toggle = useCallback((id: string) => {
    setCollapsed((prev) => {
      const next: CollapsedMap = { ...prev }
      if (next[id]) {
        delete next[id]
      } else {
        next[id] = true
      }
      writeCollapsed(next)
      return next
    })
  }, [])

  return { isCollapsed, toggle }
}
