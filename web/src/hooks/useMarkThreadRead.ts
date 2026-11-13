import type { ThreadDetail, UnifoldClient } from '@unifold/shared'
import { useQueryClient } from '@tanstack/react-query'
import { useEffect, useRef } from 'react'
import { applyBatchActionToCache } from './batchCache'
import { restoreBatchCache, snapshotBatchCache } from './useRealtimeEvents'

/**
 * 打开会话后自动将其中未读邮件标为已读，立即更新列表/文件夹缓存，失败时静默回滚。
 */
export function useMarkThreadRead(client: UnifoldClient, thread?: ThreadDetail): void {
  const queryClient = useQueryClient()
  const sentIdsRef = useRef<Set<string>>(new Set())

  useEffect(() => {
    if (!thread || typeof client.batchAction !== 'function') return
    const unreadIds: string[] = []
    const seen = new Set<string>()
    for (const item of thread.messages) {
      const id = item.message.id
      if (!item.message.is_read && id && !seen.has(id) && !sentIdsRef.current.has(id)) {
        seen.add(id)
        unreadIds.push(id)
      }
    }
    if (unreadIds.length === 0) return

    for (const id of unreadIds) {
      sentIdsRef.current.add(id)
    }

    const snapshot = snapshotBatchCache(queryClient)
    applyBatchActionToCache(queryClient, unreadIds, 'mark_read')

    let cancelled = false
    void client.batchAction(unreadIds, 'mark_read').then(
      () => {
        if (!cancelled) {
          void queryClient.invalidateQueries({ queryKey: ['folders'] })
        }
      },
      () => {
        if (!cancelled) {
          restoreBatchCache(queryClient, snapshot)
        }
      },
    )

    return () => {
      cancelled = true
    }
  }, [client, queryClient, thread])
}
