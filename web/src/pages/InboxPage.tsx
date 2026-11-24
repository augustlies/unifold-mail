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
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { t, useLocale } from '../appI18n'
import { KiroweenReaderPlaceholder } from '../components/kiroween/KiroweenReaderPlaceholder'
import { useSkin } from '../lib/skin'
import { ActionToolbar } from '../components/ActionToolbar'
import { CategoryFilter } from '../components/CategoryFilter'
import { ComposeWindow } from '../components/ComposeWindow'
import { DraftsSection } from '../components/DraftsSection'
import { MessageList } from '../components/MessageList'
import { MobileMailNav, useIsDesktop } from '../components/MobileMailNav'
import { FolderTabs, folderDisplayNames } from '../components/FolderTabs'
import { SearchBar } from '../components/SearchBar'
import { openSecurityTab } from '../components/SecuritySettingsTabs'
import type { MailSelection } from '../components/Sidebar'
import { ThreadReader } from '../components/ThreadReader'
import { VerificationCodesView } from '../components/VerificationCodesView'
import { Button } from '../components/ui/button'
import { pushViewUrl } from '../App'
import { useCompose } from '../hooks/useCompose'
import { useMailSelection } from '../hooks/useMailSelection'
import { buildComposeInitialState } from '../lib/composeInit'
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

/** 右侧阅读面板：选中会话时接入 ThreadReader，否则按 DESIGN.md 空状态提示选择邮件。 */
function ThreadPanel({ client, threadId, summary }: { client: UnifoldClient; threadId: string | null; summary?: MessageSummary | null }) {
  const haunted = useSkin() === 'kiroween'
  if (threadId) return <ThreadReader client={client} threadId={threadId} summary={summary} />
  if (haunted) return <KiroweenReaderPlaceholder />
  return (
    <aside aria-label={t('mail.reader.regionLabel')} className="flex min-h-full flex-col items-center justify-center gap-4 px-10 py-16 text-center">
      <span className="flex h-12 w-12 items-center justify-center rounded-full bg-muted/70 text-muted-foreground">
        <MailOpen aria-hidden="true" className="h-5 w-5" strokeWidth={1.75} />
      </span>
      <p className="max-w-sm font-serif text-[17px] font-normal leading-relaxed tracking-display-sm text-muted-foreground">
        {t('mail.inbox.selectPrompt')}
      </p>
    </aside>
  )
}

/** 统一收件箱：顶部搜索 + 乐观更新整理操作栏 + 去重会话列表 + 详情插槽。 */
export function InboxPage({ client }: InboxPageProps) {
  useLocale()
  const queryClient = useQueryClient()
  const [selection, setSelection] = useMailSelection()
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

  const batchMutation = useMutation<unknown, Error, BatchVariables, { snapshot: OptimisticBatchSnapshot }>({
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

  const handleToggleSelect = useCallback((id: string) => {
    setSelectedIds((prev) => (prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id]))
  }, [])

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

  const isFirstSelection = useRef(true)
  const pendingThreadRef = useRef<string | null>(null)
  useEffect(() => {
    if (isFirstSelection.current) {
      isFirstSelection.current = false
      return
    }
    setActiveThreadId(pendingThreadRef.current)
    pendingThreadRef.current = null
    setSelectedIds([])
    setActionError(null)
  }, [selection])

  const aiSettings = useQuery({
    queryKey: ['ai-settings'],
    queryFn: () => client.getAISettings(),
    enabled: selection.accountId === 'all' && Boolean(selection.category),
    staleTime: 60_000,
  })

  const selectedAccount = selection.accountId !== 'all' ? list.find((a) => a.id === selection.accountId) : undefined
  const accountFoldersQuery = useQuery({
    queryKey: ['folders', selection.accountId],
    queryFn: () => client.listFolders(selection.accountId),
    enabled: selection.accountId !== 'all',
    staleTime: 30_000,
  })
  const accountFolders = accountFoldersQuery.data?.folders ?? []
  const activeFolderName = selection.accountId !== 'all'
    ? (folderDisplayNames(accountFolders).get(selection.folderId) ?? t('nav.inbox'))
    : t('nav.inbox')

  function select(next: MailSelection) {
    setSelection(next)
  }

  const listControls = (
    <div className="flex shrink-0 flex-col gap-2.5 lg:gap-2">
      <div className="shrink-0 px-4">
        <SearchBar query={searchQuery} unreadOnly={unreadOnly} remoteSearch={remoteSearch}
          onQueryChange={(next) => { setSearchQuery(next); setRemoteSearch(false) }}
          onUnreadOnlyChange={setUnreadOnly} onRemoteSearch={() => setRemoteSearch(true)} />
      </div>
      <ActionToolbar messages={visibleMessages} selectedIds={selectedIds} activeMessageId={activeMessage?.id ?? null}
        folderRole={selection.folderRole} folders={availableFolders} errorMessage={actionError}
        onToggleSelectAll={handleToggleSelectAll} onAction={handleAction} onDismissError={() => setActionError(null)} />
      {selection.accountId === 'all' && selection.folderRole === 'drafts' ? (
        <DraftsSection client={client} accounts={list} />
      ) : null}
    </div>
  )

  const compose = useCompose()
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const composeInitial = useMemo(() => (compose.open ? (compose.initial ?? buildComposeInitialState(compose.mode, compose.detail, list, selection.accountId)) : null), [compose.seq])
  const composeNode = compose.open && composeInitial ? <ComposeWindow key={compose.seq} initial={composeInitial} accounts={list} onClose={compose.close} suggest={(q) => client.suggestContacts(q)} /> : null

  if (!isDesktop) {
    return (
      <>
        <MobileMailNav client={client} accounts={list} selection={selection} onSelect={select} activeThreadId={activeThreadId}
          onSelectThread={setActiveThreadId} searchQuery={searchQuery} remoteSearch={remoteSearch} unreadOnly={unreadOnly}
          accountsError={accounts.isError} toolbar={listControls} />
        {composeNode}
      </>
    )
  }

  return (
    <>
      {selection.folderRole === 'codes' ? (
        <div className="flex min-h-0 flex-1 flex-col bg-card lg:h-full">
          <VerificationCodesView client={client} accounts={accounts.data?.accounts ?? []}
            onOpenThread={(tid) => {
              pendingThreadRef.current = tid
              setSelection({ accountId: 'all', folderRole: 'inbox', folderId: '' })
            }} />
        </div>
      ) : (
        <div className="grid min-h-0 bg-card lg:h-full lg:grid-cols-[336px_minmax(0,1fr)] xl:grid-cols-[364px_minmax(0,1fr)] min-[1440px]:grid-cols-[396px_minmax(0,1fr)] 2xl:grid-cols-[424px_minmax(0,1fr)]">

      {/* 左栏：平整白瓷列表栏（--card 实底 + 暖灰细右缘，零玻璃零纹理）。 */}
      <div className="flex min-h-0 min-w-0 flex-col bg-card lg:border-r lg:border-border/70">
        <div className="flex shrink-0 items-baseline justify-between gap-2 px-4 pb-2 pt-3.5 lg:h-16 lg:items-center lg:border-b lg:border-border/70 lg:px-5 lg:py-0">
          {selectedAccount ? (
            <>
              <h1 className="truncate font-serif text-display-sm font-normal text-foreground">
                {activeFolderName}
              </h1>
              <span className="truncate font-mono text-xs text-faint">
                {selectedAccount.email_address}
              </span>
            </>
          ) : (
            <h1 className="font-serif text-display-sm font-normal text-foreground">
              {selection.accountId === 'all' && selection.category ? t(`mail.smart.${selection.category}`) : t('nav.inbox')}
            </h1>
          )}
        </div>
        {selection.accountId === 'all' && selection.category && aiSettings.data && !aiSettings.data.classify.configured ? (
          <div className="mx-4 mb-2 flex items-center justify-between gap-2 rounded-md bg-warning-soft px-3 py-1.5 text-xs text-warning">
            <span>{t('mail.smart.needsAi')}</span>
            <Button type="button" variant="link" size="sm" className="h-auto p-0 text-xs"
              onClick={() => { openSecurityTab('ai'); pushViewUrl('security', { tab: 'ai' }) }}>
              {t('mail.smart.openSettings')}
            </Button>
          </div>
        ) : null}
        {selection.accountId !== 'all' ? (
          <>
            <FolderTabs
              folders={accountFolders}
              selection={selection}
              onSelect={select}
              accountLabel={selectedAccount?.email_address}
            />
            <CategoryFilter value={selection.category} onChange={(category) => select(category
              ? { ...selection, category }
              : { accountId: selection.accountId, folderRole: selection.folderRole, folderId: selection.folderId })} />
          </>
        ) : null}
        {listControls}
        <MessageList
          client={client}
          accounts={list}
          selection={selection}
          searchQuery={searchQuery}
          remoteSearch={remoteSearch}
          unreadOnly={unreadOnly}
          activeThreadId={activeThreadId}
          selectedIds={selectedIds}
          onSelectThread={setActiveThreadId}
          onToggleSelect={handleToggleSelect}
        />
      </div>

      {/* 右栏：阅读大瓷板（--porcelain-reading 纯实底，内缩成一块厚边瓷板）。 */}
      <div className="relative z-[1] flex min-h-0 min-w-0 flex-col overflow-y-auto bg-porcelain-reading lg:m-2.5 lg:ml-0 lg:overflow-hidden lg:rounded-slab lg:shadow-porcelain">
        <ThreadPanel client={client} threadId={activeThreadId} summary={activeMessage} />
      </div>
        </div>
      )}
      {composeNode}
    </>
  )
}
