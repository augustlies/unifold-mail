import type { Account, MessageSummary, UnifoldClient } from '@unifold/shared'
import { useInfiniteQuery, useQueryClient } from '@tanstack/react-query'
import { Inbox } from 'lucide-react'
import { useEffect, useMemo, useRef, useState } from 'react'
import { t } from '../appI18n'
import { useSkin } from '../lib/skin'
import { prefetchAdjacentThreads, prefetchFirstScreen, prefetchThread } from '../lib/threadPrefetch'
import { KiroweenEmptyArt } from './kiroween/KiroweenEmptyArt'
import { MessageContextMenu, type MessageContextMenuFeedback } from './MessageContextMenu'
import { MessageRow, roleLabel } from './MessageRow'
import type { MailSelection } from './Sidebar'
import { Alert, AlertDescription } from './ui/alert'
import { Button } from './ui/button'
import { Skeleton } from './ui/skeleton'

export { toEpochMs, relativeTime } from './MessageRow'

export interface MessageListProps {
  client: UnifoldClient
  accounts: Account[]
  selection: MailSelection
  searchQuery: string
  remoteSearch: boolean
  unreadOnly: boolean
  activeThreadId: string | null
  selectedIds?: string[]
  onSelectThread: (threadId: string) => void
  onToggleSelect?: (messageId: string) => void
}

const PAGE_SIZE = 50

function selectionTitle(selection: MailSelection): string {
  if (selection.accountId === 'all' && selection.category) return t(`mail.smart.${selection.category}`)
  if (!selection.accountId && selection.folderRole === 'inbox') return t('mail.sidebar.viewInbox')
  return roleLabel(selection.folderRole)
}

/** 加载占位：三行与列表行同高的暖瓷骨架（14px 圆角，与凸起瓷砖同槽）。 */
function ListSkeleton() {
  return (
    <div role="status" aria-label={t('mail.list.loading')} className="flex flex-col gap-1.5 px-2.5 py-2">
      {[0, 1, 2].map((key) => (
        <div key={key} className="grid min-h-[68px] grid-cols-[16px_minmax(0,1fr)_auto] gap-x-2 rounded-row px-4 py-2.5">
          <span />
          <span className="space-y-2">
            <Skeleton className="h-3.5 w-1/3" />
            <Skeleton className="h-3.5 w-3/4" />
            <Skeleton className="h-3.5 w-2/3" />
          </span>
          <Skeleton className="h-3 w-10" />
        </div>
      ))}
    </div>
  )
}

/** 邮件/会话列表：去重摘要、颜色胶囊、会话封数、单行勾选与游标分页。 */
export function MessageList({
  client, accounts, selection, searchQuery, remoteSearch, unreadOnly,
  activeThreadId, selectedIds = [], onSelectThread, onToggleSelect,
}: MessageListProps) {
  const queryClient = useQueryClient()
  const haunted = useSkin() === 'kiroween'
  const query = useInfiniteQuery({
    queryKey: ['messages', selection, searchQuery, remoteSearch, unreadOnly],
    initialPageParam: '',
    queryFn: ({ pageParam }) => client.listMessages({
      accountId: selection.accountId,
      folderRole: selection.folderRole || undefined,
      folderId: selection.folderId || undefined,
      category: selection.category || undefined,
      q: searchQuery || undefined,
      remote: remoteSearch || undefined,
      unreadOnly: unreadOnly || undefined,
      cursor: pageParam || undefined,
      limit: PAGE_SIZE,
    }),
    getNextPageParam: (last) => last.next_cursor || undefined,
  })

  const messages = query.data?.pages.flatMap((page) => page.messages) ?? []
  const total = query.data?.pages[0]?.total
  const totalExact = query.data?.pages[0]?.total_exact
  const engine = query.data?.pages[0]?.engine
  const prevSelectionRef = useRef(selection)
  const [menuState, setMenuState] = useState<{ message: MessageSummary; point: { x: number; y: number } } | null>(null)
  const [feedback, setFeedback] = useState<MessageContextMenuFeedback | null>(null)
  const selectedSet = useMemo(() => new Set(selectedIds), [selectedIds])
  const selectionActive = selectedIds.length > 0

  useEffect(() => {
    if (!feedback) return
    const timer = setTimeout(() => setFeedback(null), 4000)
    return () => clearTimeout(timer)
  }, [feedback])

  useEffect(() => {
    const prev = prevSelectionRef.current
    if (prev.accountId !== selection.accountId || prev.folderRole !== selection.folderRole || prev.folderId !== selection.folderId || prev.category !== selection.category) {
      prevSelectionRef.current = selection
      if (searchQuery) window.dispatchEvent(new CustomEvent('unifold:clear-search'))
    }
  }, [selection, searchQuery])

  useEffect(() => {
    if (query.isLoading || query.isError) return
    window.dispatchEvent(new CustomEvent('unifold:search-empty', { detail: { empty: Boolean(searchQuery) && messages.length === 0 } }))
  }, [query.isLoading, query.isError, searchQuery, messages.length])

  useEffect(() => {
    if (query.isLoading || query.isError || messages.length === 0) return
    prefetchFirstScreen(queryClient, client, messages)
  }, [query.isLoading, query.isError, messages, queryClient, client])

  useEffect(() => {
    if (!activeThreadId || messages.length === 0) return
    prefetchAdjacentThreads(queryClient, client, messages, activeThreadId)
  }, [activeThreadId, messages, queryClient, client])

  return (
    <section aria-label={t('mail.list.regionLabel')} className="flex min-h-0 flex-1 flex-col bg-card lg:bg-transparent">
      <h2 className="px-4 pt-3 pb-1 text-base font-semibold text-foreground lg:sr-only">{selectionTitle(selection)}</h2>
      <header className="flex items-center gap-2 px-4 py-1.5 text-xs text-muted-foreground lg:h-7 lg:py-1 lg:text-[11px]">
        {typeof total === 'number' ? <span className="tabular-nums">{totalExact === false
          ? t('mail.list.totalPartial', { count: total })
          : t('mail.list.total', { count: total })}</span> : null}
        {searchQuery ? <span>{t('mail.list.searching', { query: searchQuery })}</span> : null}
        {engine ? <span>{t('mail.list.engine', { engine })}</span> : null}
        {remoteSearch ? <span>{t('mail.list.remote')}</span> : null}
      </header>

      {feedback ? (
        <div className="px-4 pb-2">
          <Alert variant={feedback.kind === 'error' ? 'destructive' : 'default'}>
            <AlertDescription>{feedback.text}</AlertDescription>
          </Alert>
        </div>
      ) : null}

      {query.isLoading ? <ListSkeleton /> : null}
      {query.isError ? (
        <p role="alert" className="px-4 py-6 text-sm text-destructive">{t('mail.list.loadFailed')}</p>
      ) : null}
      {!query.isLoading && !query.isError && messages.length === 0 ? (
        <div className="mx-2.5 mt-2 flex flex-col items-center gap-2 rounded-row bg-muted/40 px-4 py-12 text-center">
          {haunted ? (
            <>
              <KiroweenEmptyArt kind={searchQuery ? 'search' : 'inbox'} />
              <p className="text-sm font-medium text-foreground">{t(searchQuery ? 'kiroween.empty.search.title' : 'kiroween.empty.inbox.title')}</p>
              <p className="text-sm text-muted-foreground">{t(searchQuery ? 'kiroween.empty.search.hint' : 'kiroween.empty.inbox.hint')}</p>
            </>
          ) : (
            <>
              <Inbox aria-hidden="true" className="h-6 w-6 text-faint" strokeWidth={1.75} />
              <p className="text-sm text-muted-foreground">{selection.category && !searchQuery ? t('mail.smart.empty') : t('mail.list.empty')}</p>
            </>
          )}
        </div>
      ) : null}

      {/* 滚动槽留出 px-2.5 py-2：凸起选中瓷砖的暖灰落影不被滚动容器裁切。 */}
      <ul className="flex min-h-0 flex-1 flex-col gap-0.5 overflow-y-auto border-t border-border/70 px-2.5 py-2 lg:border-t-0">
        {messages.map((message) => (
          <MessageRow key={message.id} message={message} accounts={accounts}
            active={activeThreadId !== null && message.thread_id === activeThreadId}
            selected={selectedSet.has(message.id)}
            selectionActive={selectionActive}
            onSelect={() => onSelectThread(message.thread_id || message.id)}
            onPrefetch={() => prefetchThread(queryClient, client, message.thread_id || message.id)}
            onToggleSelect={onToggleSelect ? () => onToggleSelect(message.id) : undefined}
            onOpenContextMenu={(msg, point) => setMenuState({ message: msg, point })} />
        ))}
      </ul>

      <MessageContextMenu
        client={client}
        message={menuState?.message ?? null}
        point={menuState?.point ?? null}
        onClose={() => setMenuState(null)}
        onFeedback={setFeedback}
      />

      {query.hasNextPage ? (
        <div className="border-t border-border/70 p-2 text-center">
          <Button type="button" variant="outline" size="sm" disabled={query.isFetchingNextPage}
            onClick={() => void query.fetchNextPage()}>
            {query.isFetchingNextPage ? t('mail.list.loadingMore') : t('mail.list.loadMore')}
          </Button>
        </div>
      ) : null}
    </section>
  )
}
