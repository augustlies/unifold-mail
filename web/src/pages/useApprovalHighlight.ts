import type { ApprovalListItem } from '@unifold/shared'
import { useEffect, useState } from 'react'
import { t } from '../appI18n'
import type { ApprovalFilter } from './ApprovalStatusFilter'

const HIGHLIGHT_MS = 2000

function readApprovalParam(): string | null {
  if (typeof window === 'undefined') return null
  const id = new URLSearchParams(window.location.search).get('approval')
  return id && id.trim() ? id.trim() : null
}

function clearApprovalParam(): void {
  if (typeof window === 'undefined') return
  const params = new URLSearchParams(window.location.search)
  if (!params.has('approval')) return
  params.delete('approval')
  const qs = params.toString()
  window.history.replaceState(null, '', qs ? `${window.location.pathname}?${qs}` : window.location.pathname)
}

export interface UseApprovalHighlightOptions {
  filter: ApprovalFilter
  setFilter: (next: ApprovalFilter) => void
  list: ApprovalListItem[]
  isLoading: boolean
  isFetchingNextPage: boolean
  hasNextPage: boolean
  fetchNextPage: () => Promise<unknown>
  onMissing: (message: string) => void
}

/**
 * 读 URL `?approval=<id>` 或 `unifold:view` 事件里的 `approvalId`：
 * 自动切到「待确认」、翻页定位目标卡片、`scrollIntoView`、2 秒高亮并清理 URL 参数。
 */
export function useApprovalHighlight({
  filter,
  setFilter,
  list,
  isLoading,
  isFetchingNextPage,
  hasNextPage,
  fetchNextPage,
  onMissing,
}: UseApprovalHighlightOptions): { highlightedId: string | null } {
  const [targetId, setTargetId] = useState<string | null>(() => readApprovalParam())
  const [highlightedId, setHighlightedId] = useState<string | null>(null)

  useEffect(() => {
    const onView = (event: Event) => {
      const detail = (event as CustomEvent<{ view?: string; approvalId?: string }>).detail
      if (detail?.view === 'approvals' && detail.approvalId) {
        setTargetId(detail.approvalId)
      }
    }
    window.addEventListener('unifold:view', onView)
    return () => window.removeEventListener('unifold:view', onView)
  }, [])

  useEffect(() => {
    if (!targetId) return
    if (filter !== 'pending') {
      setFilter('pending')
      return
    }
    if (isLoading || isFetchingNextPage) return

    const found = list.some((item) => item.id === targetId)
    if (found) {
      const el = document.querySelector(`[data-approval-id="${targetId}"]`)
      if (el && typeof el.scrollIntoView === 'function') {
        el.scrollIntoView({ block: 'center' })
      }
      setHighlightedId(targetId)
      setTargetId(null)
      clearApprovalParam()
      return
    }

    if (hasNextPage) {
      void fetchNextPage()
      return
    }

    onMissing(t('errors.approvalAlreadyDecided'))
    setTargetId(null)
    clearApprovalParam()
  }, [targetId, filter, setFilter, isLoading, isFetchingNextPage, list, hasNextPage, fetchNextPage, onMissing])

  useEffect(() => {
    if (!highlightedId) return
    const timer = setTimeout(() => setHighlightedId(null), HIGHLIGHT_MS)
    return () => clearTimeout(timer)
  }, [highlightedId])

  return { highlightedId }
}
