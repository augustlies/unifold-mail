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
import { MailOpen } from 'lucide-react'
import { useCallback, useEffect, useLayoutEffect, useState } from 'react'
import { createPortal } from 'react-dom'
import { t } from '../appI18n'
import { ActionToolbar } from '../components/ActionToolbar'
import { MessageList } from '../components/MessageList'
import { MobileMailNav, useIsDesktop } from '../components/MobileMailNav'
import { SearchBar } from '../components/SearchBar'
import { MAIL_SIDEBAR_SLOT_ID, Sidebar, type MailSelection } from '../components/Sidebar'
import { ThreadReader } from '../components/ThreadReader'
import { Skeleton } from '../components/ui/skeleton'
import { cn } from '../lib/utils'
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

/** 找应用外壳侧栏里的邮箱导航挂载点；找不到（如单独渲染本页）时本页自带 288px 侧栏列。 */
function useSidebarSlot(): HTMLElement | null {
  const [slot, setSlot] = useState<HTMLElement | null>(null)
  useLayoutEffect(() => {
    setSlot(document.getElementById(MAIL_SIDEBAR_SLOT_ID))
  }, [])
  return slot
}

/** 右侧阅读面板：选中会话时接入 ThreadReader，否则按 DESIGN.md 空状态提示选择邮件。 */
function ThreadPanel({ client, threadId }: { client: UnifoldClient; threadId: string | null }) {
  if (threadId) return <ThreadReader client={client} threadId={threadId} />
  return (
    <aside aria-label={t('mail.reader.regionLabel')}
      className="flex flex-col items-center justify-center gap-2 px-10 py-16 text-center">
      <MailOpen aria-hidden="true" className="h-6 w-6 text-muted-foreground" strokeWidth={1.75} />
      <p className="max-w-xs text-sm text-muted-foreground">{t('mail.inbox.selectPrompt')}</p>
    </aside>
  )
}

/** 邮箱列表加载中：与侧栏邮箱行同高（44px）的 Skeleton。 */
function SidebarSkeleton() {
  return (
    <div aria-hidden="true" className="space-y-1 px-2 py-1">
      {[0, 1].map((key) => (
        <div key={key} className="flex h-11 items-center gap-2.5">
          <Skeleton className="h-7 w-7 rounded-full" />
          <Skeleton className="h-3.5 flex-1" />
        </div>
      ))}
    </div>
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
  const sidebarSlot = useSidebarSlot()
  const isDesktop = useIsDesktop()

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

  const listControls = (
    <>
      <div className="shrink-0 px-4 pb-3">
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
      </div>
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
    </>
  )

  if (!isDesktop) {
    return (
      <MobileMailNav
        client={client}
        accounts={list}
        selection={selection}
        onSelect={select}
        activeThreadId={activeThreadId}
        onSelectThread={setActiveThreadId}
        searchQuery={searchQuery}
        remoteSearch={remoteSearch}
        unreadOnly={unreadOnly}
        accountsError={accounts.isError}
        toolbar={listControls}
      />
    )
  }

  const sidebar = (
    <div className="flex min-h-0 flex-1 flex-col">
      {accounts.isError ? (
        <p role="alert" className="px-2 py-1 text-xs text-destructive">
          {t('mail.inbox.accountsLoadFailed')}
        </p>
      ) : null}
      {accounts.isLoading ? <SidebarSkeleton /> : null}
      <Sidebar client={client} accounts={list} selection={selection} onSelect={select} />
    </div>
  )

  return (
    <div className={cn('grid min-h-0 bg-background lg:h-full',
      sidebarSlot ? 'lg:grid-cols-[400px_minmax(0,1fr)]' : 'lg:grid-cols-[288px_400px_minmax(0,1fr)]')}>
      {sidebarSlot ? createPortal(sidebar, sidebarSlot) : (
        <div className="flex min-h-0 flex-col bg-sidebar px-3 py-4">{sidebar}</div>
      )}

      <div className="flex min-h-0 min-w-0 flex-col border-l border-border bg-card">
        <div className="flex h-[52px] shrink-0 items-center px-4">
          <h1 className="font-serif text-xl font-bold leading-7 tracking-[.01em] text-foreground">{t('nav.inbox')}</h1>
        </div>
        {listControls}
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

      <div className="relative z-[1] min-h-0 min-w-0 overflow-y-auto bg-card shadow-pane">
        <ThreadPanel client={client} threadId={activeThreadId} />
      </div>
    </div>
  )
}
