import type { Account, AccountList, BatchActionType, ParsedEvent } from '@unifold/shared'
import type { QueryClient } from '@tanstack/react-query'
import { applyBatchActionToCache } from './batchCache'

interface UpdatedEventPayload {
  message_ids?: string[]
  action?: BatchActionType
  target_folder_id?: string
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
