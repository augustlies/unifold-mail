import type {
  Account,
  AccountList,
  BatchActionType,
  FolderList,
  MessageList,
  MessageSummary,
  ParsedEvent,
  ThreadDetail,
  UnifoldClient,
} from '@unifold/shared'
import type { InfiniteData, QueryClient } from '@tanstack/react-query'
import { useQueryClient } from '@tanstack/react-query'
import { useEffect } from 'react'

export interface UseRealtimeEventsOptions {
  /** 是否开启 SSE 订阅；未传或 true 时启用。 */
  enabled?: boolean
}

export interface OptimisticBatchSnapshot {
  messages: Array<[readonly unknown[], InfiniteData<MessageList> | undefined]>
  folders: Array<[readonly unknown[], FolderList | undefined]>
  threads: Array<[readonly unknown[], ThreadDetail | undefined]>
}

interface UpdatedEventPayload {
  message_ids?: string[]
  action?: BatchActionType
  target_folder_id?: string
}

const REMOVAL_ACTIONS = new Set<BatchActionType>([
  'archive',
  'trash',
  'move',
  'delete_permanently',
])

function updateFlagOnMessage<T extends { is_read: boolean; is_starred: boolean }>(
  message: T,
  action: BatchActionType,
): T {
  switch (action) {
    case 'mark_read':
      return message.is_read ? message : { ...message, is_read: true }
    case 'mark_unread':
      return !message.is_read ? message : { ...message, is_read: false }
    case 'star':
      return message.is_starred ? message : { ...message, is_starred: true }
    case 'unstar':
      return !message.is_starred ? message : { ...message, is_starred: false }
    default:
      return message
  }
}

/**
 * 在 React Query 缓存中对指定邮件 ID 集合执行本地乐观/增量状态变更：
 * 收集受影响的原邮件，更新列表分页、会话详情与文件夹未读数/总数。
 */
export function applyBatchActionToCache(
  queryClient: QueryClient,
  messageIds: readonly string[],
  action: BatchActionType,
  targetFolderId?: string,
): void {
  const idSet = new Set(messageIds.filter(Boolean))
  if (idSet.size === 0) return

  const affected = new Map<string, MessageSummary>()
  for (const [, data] of queryClient.getQueriesData<InfiniteData<MessageList>>({ queryKey: ['messages'] })) {
    for (const page of data?.pages ?? []) {
      for (const msg of page.messages) {
        if (idSet.has(msg.id) && !affected.has(msg.id)) {
          affected.set(msg.id, msg)
        }
      }
    }
  }

  const isRemoval = REMOVAL_ACTIONS.has(action)

  queryClient.setQueriesData<InfiniteData<MessageList>>(
    { queryKey: ['messages'] },
    (current) => {
      if (!current) return current
      let removedCount = 0
      const pages = current.pages.map((page) => {
        if (isRemoval) {
          const next = page.messages.filter((msg) => !idSet.has(msg.id))
          removedCount += page.messages.length - next.length
          return next.length === page.messages.length ? page : { ...page, messages: next }
        }
        let changed = false
        const next = page.messages.map((msg) => {
          if (!idSet.has(msg.id)) return msg
          const updated = updateFlagOnMessage(msg, action)
          if (updated !== msg) changed = true
          return updated
        })
        return changed ? { ...page, messages: next } : page
      })
      if (removedCount > 0 && pages[0]) {
        pages[0] = { ...pages[0], total: Math.max(0, pages[0].total - removedCount) }
      }
      return { ...current, pages }
    },
  )

  queryClient.setQueriesData<ThreadDetail>(
    { queryKey: ['thread'] },
    (current) => {
      if (!current) return current
      if (isRemoval) {
        const next = current.messages.filter((detail) => !idSet.has(detail.message.id))
        return next.length === current.messages.length ? current : { ...current, messages: next }
      }
      let changed = false
      const next = current.messages.map((detail) => {
        if (!idSet.has(detail.message.id)) return detail
        const updated = updateFlagOnMessage(detail.message, action)
        if (updated === detail.message) return detail
        changed = true
        return { ...detail, message: updated }
      })
      return changed ? { ...current, messages: next } : current
    },
  )

  if (affected.size === 0) return

  const unreadDeltaByFolder = new Map<string, number>()
  const totalDeltaByFolder = new Map<string, number>()
  const roleTargets = new Map<string, { unreadDelta: number; totalDelta: number }>()

  const addDelta = (map: Map<string, number>, key: string, delta: number) => {
    if (!key || delta === 0) return
    map.set(key, (map.get(key) ?? 0) + delta)
  }

  for (const msg of affected.values()) {
    if (action === 'mark_read' && !msg.is_read) {
      addDelta(unreadDeltaByFolder, msg.folder_id, -1)
    } else if (action === 'mark_unread' && msg.is_read) {
      addDelta(unreadDeltaByFolder, msg.folder_id, 1)
    } else if (isRemoval) {
      if (!msg.is_read) addDelta(unreadDeltaByFolder, msg.folder_id, -1)
      addDelta(totalDeltaByFolder, msg.folder_id, -1)
      if (action === 'move' && targetFolderId) {
        if (!msg.is_read) addDelta(unreadDeltaByFolder, targetFolderId, 1)
        addDelta(totalDeltaByFolder, targetFolderId, 1)
      } else if (action === 'archive' || action === 'trash') {
        const key = `${msg.account_id}:${action}`
        const prev = roleTargets.get(key) ?? { unreadDelta: 0, totalDelta: 0 }
        roleTargets.set(key, {
          unreadDelta: prev.unreadDelta + (msg.is_read ? 0 : 1),
          totalDelta: prev.totalDelta + 1,
        })
      }
    }
  }

  if (unreadDeltaByFolder.size === 0 && totalDeltaByFolder.size === 0 && roleTargets.size === 0) {
    return
  }

  queryClient.setQueriesData<FolderList>(
    { queryKey: ['folders'] },
    (current) => {
      if (!current) return current
      let changed = false
      const folders = current.folders.map((folder) => {
        const byIdUnread = unreadDeltaByFolder.get(folder.id) ?? 0
        const byIdTotal = totalDeltaByFolder.get(folder.id) ?? 0
        const byRole = roleTargets.get(`${folder.account_id}:${folder.role}`)
        const uDelta = byIdUnread + (byRole?.unreadDelta ?? 0)
        const tDelta = byIdTotal + (byRole?.totalDelta ?? 0)
        if (uDelta === 0 && tDelta === 0) return folder
        changed = true
        return {
          ...folder,
          unread_count: Math.max(0, folder.unread_count + uDelta),
          total_count: Math.max(0, folder.total_count + tDelta),
        }
      })
      return changed ? { ...current, folders } : current
    },
  )
}

/** 拍摄当前邮件列表、会话与文件夹缓存快照，供乐观更新失败回滚。 */
export function snapshotBatchCache(queryClient: QueryClient): OptimisticBatchSnapshot {
  return {
    messages: queryClient.getQueriesData<InfiniteData<MessageList>>({ queryKey: ['messages'] }),
    folders: queryClient.getQueriesData<FolderList>({ queryKey: ['folders'] }),
    threads: queryClient.getQueriesData<ThreadDetail>({ queryKey: ['thread'] }),
  }
}

/** 将缓存恢复至乐观更新前的快照。 */
export function restoreBatchCache(queryClient: QueryClient, snapshot: OptimisticBatchSnapshot | undefined): void {
  if (!snapshot) return
  for (const [key, data] of snapshot.messages) {
    queryClient.setQueryData(key, data)
  }
  for (const [key, data] of snapshot.folders) {
    queryClient.setQueryData(key, data)
  }
  for (const [key, data] of snapshot.threads) {
    queryClient.setQueryData(key, data)
  }
}

/** 处理单条 SSE 实时事件，增量更新或刷新 React Query 缓存。 */
export function handleRealtimeEvent(queryClient: QueryClient, event: ParsedEvent): void {
  const frame = event.data
  const type = event.type || frame.type

  switch (type) {
    case 'message.updated': {
      const payload = (frame.data ?? {}) as UpdatedEventPayload
      const ids = Array.isArray(payload.message_ids)
        ? payload.message_ids
        : frame.message_id
          ? [frame.message_id]
          : []
      if (ids.length > 0 && payload.action) {
        applyBatchActionToCache(queryClient, ids, payload.action, payload.target_folder_id)
      } else {
        void queryClient.invalidateQueries({ queryKey: ['messages'] })
        void queryClient.invalidateQueries({ queryKey: ['folders'] })
        void queryClient.invalidateQueries({ queryKey: ['thread'] })
      }
      break
    }
    case 'message.new': {
      void queryClient.invalidateQueries({ queryKey: ['messages'] })
      if (frame.account_id) {
        void queryClient.invalidateQueries({ queryKey: ['folders', frame.account_id] })
      } else {
        void queryClient.invalidateQueries({ queryKey: ['folders'] })
      }
      if (frame.thread_id) {
        void queryClient.invalidateQueries({ queryKey: ['thread', frame.thread_id] })
      }
      break
    }
    case 'account.status': {
      const statusData = (frame.data ?? {}) as { status?: Account['status']; last_error?: string }
      if (frame.account_id && statusData.status) {
        queryClient.setQueryData<AccountList>(['accounts'], (current) => {
          if (!current) return current
          return {
            ...current,
            accounts: current.accounts.map((acc) =>
              acc.id === frame.account_id
                ? {
                    ...acc,
                    status: statusData.status ?? acc.status,
                    last_error: statusData.last_error ?? acc.last_error,
                  }
                : acc,
            ),
          }
        })
      }
      void queryClient.invalidateQueries({ queryKey: ['accounts'] })
      if (frame.account_id) {
        void queryClient.invalidateQueries({ queryKey: ['folders', frame.account_id] })
      }
      break
    }
    case 'resync_required': {
      void queryClient.invalidateQueries({ queryKey: ['accounts'] })
      void queryClient.invalidateQueries({ queryKey: ['folders'] })
      void queryClient.invalidateQueries({ queryKey: ['messages'] })
      void queryClient.invalidateQueries({ queryKey: ['thread'] })
      break
    }
    default:
      break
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
