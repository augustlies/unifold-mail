import type { FolderList, MessageList, ThreadDetail, UnifoldClient } from '@unifold/shared'
import type { InfiniteData, QueryClient } from '@tanstack/react-query'
import { useQueryClient } from '@tanstack/react-query'
import { useEffect } from 'react'
import { isMessageListData } from './batchCache'
import { handleRealtimeEvent } from './realtimeEvents'

export { applyBatchActionToCache } from './batchCache'
export { handleRealtimeEvent } from './realtimeEvents'

export interface UseRealtimeEventsOptions {
  /** 是否开启 SSE 订阅；未传或 true 时启用。 */
  enabled?: boolean
}

export interface OptimisticBatchSnapshot {
  messages: Array<[readonly unknown[], InfiniteData<MessageList>]>
  folders: Array<[readonly unknown[], FolderList | undefined]>
  threads: Array<[readonly unknown[], ThreadDetail | undefined]>
}

/** 拍摄当前邮件列表、会话与文件夹缓存快照，供乐观更新失败回滚。 */
export function snapshotBatchCache(queryClient: QueryClient): OptimisticBatchSnapshot {
  const messages = queryClient
    .getQueriesData<InfiniteData<MessageList>>({ queryKey: ['messages'] })
    .filter((entry): entry is [readonly unknown[], InfiniteData<MessageList>] => isMessageListData(entry[1]))
  return {
    messages,
    folders: queryClient.getQueriesData<FolderList>({ queryKey: ['folders'] }),
    threads: queryClient.getQueriesData<ThreadDetail>({ queryKey: ['thread'] }),
  }
}

/** 将缓存恢复至乐观更新前的快照。 */
export function restoreBatchCache(queryClient: QueryClient, snapshot: OptimisticBatchSnapshot | undefined): void {
  if (!snapshot) return
  for (const [key, data] of snapshot.messages) {
    if (!isMessageListData(data)) continue
    queryClient.setQueryData(key, data)
  }
  for (const [key, data] of snapshot.folders) {
    queryClient.setQueryData(key, data)
  }
  for (const [key, data] of snapshot.threads) {
    queryClient.setQueryData(key, data)
  }
}

/**
 * 订阅 `/api/v1/events` SSE 实时事件流，多标签页/多设备同步已读状态、新邮件通知与账号状态。
 */
export function useRealtimeEvents(
  client: UnifoldClient,
  options: UseRealtimeEventsOptions = {},
): void {
  const queryClient = useQueryClient()
  const enabled = options.enabled ?? true

  useEffect(() => {
    if (!enabled || typeof client.subscribeEvents !== 'function') return undefined
    const subscription = client.subscribeEvents((event) => {
      handleRealtimeEvent(queryClient, event)
    })
    return () => {
      subscription.close()
    }
  }, [client, enabled, queryClient])
}
