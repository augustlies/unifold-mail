import type { BatchActionType, FolderList, MessageList, MessageSummary, ThreadDetail } from '@unifold/shared'
import type { InfiniteData, QueryClient } from '@tanstack/react-query'

const REMOVAL_ACTIONS = new Set<BatchActionType>([
  'archive',
  'trash',
  'move',
  'delete_permanently',
])

/** 判断缓存值是否为邮件列表的分页结构；`['messages']` 前缀下还混有验证码等非分页缓存。 */
export function isMessageListData(value: unknown): value is InfiniteData<MessageList> {
  if (!value || typeof value !== 'object') return false
  const pages = (value as { pages?: unknown }).pages
  if (!Array.isArray(pages)) return false
  return pages.every((page) => {
    if (!page || typeof page !== 'object') return false
    return Array.isArray((page as { messages?: unknown }).messages)
  })
}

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
    if (!isMessageListData(data)) continue
    for (const page of data.pages) {
      for (const msg of page.messages) {
        if (idSet.has(msg.id) && !affected.has(msg.id)) {
          affected.set(msg.id, msg)
        }
      }
    }
  }

  const isRemoval = REMOVAL_ACTIONS.has(action)

  for (const [queryKey, data] of queryClient.getQueriesData<InfiniteData<MessageList>>({ queryKey: ['messages'] })) {
    if (!isMessageListData(data)) continue
    const filter = queryKey[1] as { starred?: boolean; folder_role?: string } | undefined
    const removeOnUnstar = action === 'unstar' && Boolean(filter?.starred || filter?.folder_role === 'flagged')
    const shouldRemove = isRemoval || removeOnUnstar
    let removedCount = 0
    const pages = data.pages.map((page) => {
      if (shouldRemove) {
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
    queryClient.setQueryData(queryKey, { ...data, pages })
  }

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
    } else if ((action === 'star' && !msg.is_starred) || (action === 'unstar' && msg.is_starred)) {
      const sign = action === 'star' ? 1 : -1
      const key = `${msg.account_id}:flagged`
      const prev = roleTargets.get(key) ?? { unreadDelta: 0, totalDelta: 0 }
      roleTargets.set(key, {
        unreadDelta: prev.unreadDelta + (msg.is_read ? 0 : sign),
        totalDelta: prev.totalDelta + sign,
      })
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
