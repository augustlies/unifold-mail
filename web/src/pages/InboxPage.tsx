import type {
  BatchActionType,
  Folder,
  FolderList,
  MessageList as MessageListPage,
  MessageSummary,
  UnifoldClient,
} from '@unifold/shared'
import type { InfiniteData } from '@tanstack/react-query'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useCallback, useEffect, useState } from 'react'
import { t } from '../appI18n'
import { ActionToolbar } from '../components/ActionToolbar'
import { MessageList } from '../components/MessageList'
import { SearchBar } from '../components/SearchBar'
import { Sidebar, type MailSelection } from '../components/Sidebar'
import { ThreadReader } from '../components/ThreadReader'
import {
  applyBatchActionToCache,
  restoreBatchCache,
  snapshotBatchCache,
  useRealtimeEvents,
  type OptimisticBatchSnapshot,
} from '../hooks/useRealtimeEvents'

export interface InboxPageProps {
  client: UnifoldClient
}

interface BatchVariables {
  ids: string[]
  action: BatchActionType
  targetFolderId?: string
}

const DEFAULT_SELECTION: MailSelection = { accountId: 'all', folderRole: 'inbox', folderId: '' }

/** 右侧阅读面板：选中会话时接入 ThreadReader，否则提示选择邮件。 */
function ThreadPanel({ client, threadId }: { client: UnifoldClient; threadId: string | null }) {
  if (threadId) return <ThreadReader client={client} threadId={threadId} />
  return (
    <aside aria-label={t('mail.reader.regionLabel')} className="rounded-xl border border-dashed border-slate-300 bg-white p-6 text-sm text-slate-500">
      <p>{t('mail.inbox.selectPrompt')}</p>
    </aside>
  )
}

/** 统一收件箱：左侧导航 + 顶部搜索 + 乐观更新整理操作栏 + 去重会话列表 + 详情插槽。 */
export function InboxPage({ client }: InboxPageProps) {
  const queryClient = useQueryClient()
  const [selection, setSelection] = useState<MailSelection>(DEFAULT_SELECTION)
  const [searchQuery, setSearchQuery] = useState('')
  const [remoteSearch, setRemoteSearch] = useState(false)
  const [unreadOnly, setUnreadOnly] = useState(false)
  // 挂载时读一次 `?thread=`（系统通知点击直达），有值即打开该会话。
  const [activeThreadId, setActiveThreadId] = useState<string | null>(
    () => new URLSearchParams(window.location.search).get('thread') || null,
  )
  const [selectedIds, setSelectedIds] = useState<string[]>([])
  const [actionError, setActionError] = useState<string | null>(null)
  const [, setCacheTick] = useState(0)

  useRealtimeEvents(client)

  useEffect(() => {
    let frame = 0
    const unsubscribe = queryClient.getQueryCache().subscribe((event) => {
      if (event.type === 'updated' || event.type === 'removed') {
        cancelAnimationFrame(frame)
        frame = requestAnimationFrame(() => {
          setCacheTick((tick) => tick + 1)
        })
      }
    })
    return () => {
      cancelAnimationFrame(frame)
      unsubscribe()
    }
  }, [queryClient])

  const accounts = useQuery({
    queryKey: ['accounts'],
    queryFn: () => client.listAccounts(),
    staleTime: 15_000,
  })

  const list = accounts.data?.accounts ?? []

  const messagePages = queryClient.getQueryData<InfiniteData<MessageListPage>>([
    'messages',
    selection,
    searchQuery,
    remoteSearch,
    unreadOnly,
  ])
  const visibleMessages: MessageSummary[] =
    messagePages?.pages.flatMap((page) => page.messages) ?? []

  const activeMessage = activeThreadId
    ? visibleMessages.find((m) => m.thread_id === activeThreadId || m.id === activeThreadId) ?? null
    : null

  const availableFolders: Folder[] = []
  for (const [, folderData] of queryClient.getQueriesData<FolderList>({ queryKey: ['folders'] })) {
    for (const folder of folderData?.folders ?? []) {
      if (selection.accountId === 'all' || folder.account_id === selection.accountId) {
        availableFolders.push(folder)
      }
    }
  }

  const batchMutation = useMutation<
    unknown,
    Error,
    BatchVariables,
    { snapshot: OptimisticBatchSnapshot }
  >({
    mutationFn: ({ ids, action, targetFolderId }) => {
      if (typeof client.batchAction !== 'function') {
        return Promise.reject(new Error(t('mail.inbox.batchUnavailable')))
      }
      return client.batchAction(ids, action, targetFolderId)
    },
    onMutate: async ({ ids, action, targetFolderId }) => {
      setActionError(null)
      await queryClient.cancelQueries({ queryKey: ['messages'] })
      await queryClient.cancelQueries({ queryKey: ['folders'] })
      const snapshot = snapshotBatchCache(queryClient)
      applyBatchActionToCache(queryClient, ids, action, targetFolderId)
      return { snapshot }
    },
    onError: (err, _variables, context) => {
      restoreBatchCache(queryClient, context?.snapshot)
      setActionError(err.message || t('mail.inbox.actionFailed'))
    },
    onSuccess: (_data, { ids, action }) => {
      if (
        action === 'archive' ||
        action === 'trash' ||
        action === 'move' ||
        action === 'delete_permanently'
      ) {
        setSelectedIds((prev) => prev.filter((id) => !ids.includes(id)))
        if (activeMessage && ids.includes(activeMessage.id)) {
          setActiveThreadId(null)
        }
      }
    },
  })

  const handleToggleSelectAll = useCallback(() => {
    const visibleIds = visibleMessages.map((m) => m.id)
    if (visibleIds.length === 0) return
    setSelectedIds((prev) => {
      const prevSet = new Set(prev)
      const allSelected = visibleIds.every((id) => prevSet.has(id))
      return allSelected ? [] : visibleIds
    })
  }, [visibleMessages])

  const handleAction = useCallback(
    (action: BatchActionType, targetFolderId?: string, targetIds?: string[]) => {
      const ids =
        targetIds && targetIds.length > 0
          ? targetIds
          : selectedIds.length > 0
            ? selectedIds
            : activeMessage
              ? [activeMessage.id]
              : []
      if (ids.length === 0) return
      batchMutation.mutate({ ids, action, targetFolderId })
    },
    [activeMessage, batchMutation, selectedIds],
  )

  function select(next: MailSelection) {
    setSelection(next)
    setActiveThreadId(null)
    setSelectedIds([])
    setActionError(null)
  }

  return (
    <div className="grid gap-4 lg:grid-cols-[16rem_minmax(0,1fr)_20rem]">
      <div className="rounded-xl border border-slate-200 bg-white p-2 shadow-sm">
        {accounts.isError ? (
          <p role="alert" className="px-2 py-1 text-xs text-red-600">
            {t('mail.inbox.accountsLoadFailed')}
          </p>
        ) : null}
        <Sidebar client={client} accounts={list} selection={selection} onSelect={select} />
      </div>

      <div className="flex min-h-0 flex-col gap-3">
        <SearchBar
          query={searchQuery}
          unreadOnly={unreadOnly}
          remoteSearch={remoteSearch}
          onQueryChange={(next) => {
            setSearchQuery(next)
            setRemoteSearch(false)
          }}
          onUnreadOnlyChange={setUnreadOnly}
          onRemoteSearch={() => setRemoteSearch(true)}
        />
        <ActionToolbar
          messages={visibleMessages}
          selectedIds={selectedIds}
          activeMessageId={activeMessage?.id ?? null}
          folderRole={selection.folderRole}
          folders={availableFolders}
          errorMessage={actionError}
          onToggleSelectAll={handleToggleSelectAll}
          onAction={handleAction}
          onDismissError={() => setActionError(null)}
        />
        <MessageList
          client={client}
          accounts={list}
          selection={selection}
          searchQuery={searchQuery}
          remoteSearch={remoteSearch}
          unreadOnly={unreadOnly}
          activeThreadId={activeThreadId}
          onSelectThread={setActiveThreadId}
        />
      </div>

      <ThreadPanel client={client} threadId={activeThreadId} />
    </div>
  )
}
