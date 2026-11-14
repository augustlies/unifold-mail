import type { Account, MessageSummary, UnifoldClient } from '@unifold/shared'
import { useInfiniteQuery } from '@tanstack/react-query'
import { Inbox, Paperclip } from 'lucide-react'
import { useEffect, useRef, useState, type KeyboardEvent, type MouseEvent, type TouchEvent } from 'react'
import { t } from '../appI18n'
import { cn } from '../lib/utils'
import { Alert, AlertDescription } from './ui/alert'
import { Badge } from './ui/badge'
import { Button } from './ui/button'
import { Skeleton } from './ui/skeleton'
import {
  isContextMenuAllowed,
  MessageContextMenu,
  type MessageContextMenuFeedback,
} from './MessageContextMenu'
import type { MailSelection } from './Sidebar'

export interface MessageListProps {
  client: UnifoldClient
  accounts: Account[]
  selection: MailSelection
  searchQuery: string
  remoteSearch: boolean
  unreadOnly: boolean
  activeThreadId: string | null
  onSelectThread: (threadId: string) => void
}

const ROLE_LABEL_KEYS: Record<string, string> = {
  inbox: 'mail.list.roleInbox', sent: 'mail.list.roleSent', drafts: 'mail.list.roleDrafts',
  trash: 'mail.list.roleTrash', junk: 'mail.list.roleJunk', archive: 'mail.list.roleArchive',
  all: 'mail.list.roleAll', important: 'mail.list.roleImportant', starred: 'mail.list.roleStarred',
  custom: 'mail.list.roleCustom',
}

const PAGE_SIZE = 50

/** 后端时间戳可能是秒或毫秒（`UnixMilli`），统一归一化为毫秒。 */
export function toEpochMs(value: number): number {
  return value > 1e11 ? value : value * 1000
}

/** 相对时间：刚刚 / N 分钟前 / N 小时前 / N 天前 / 日期。 */
export function relativeTime(epochMsOrSeconds: number, now: number = Date.now()): string {
  if (!epochMsOrSeconds) return ''
  const ms = toEpochMs(epochMsOrSeconds)
  const diff = Math.max(0, Math.floor((now - ms) / 1000))
  if (diff < 60) return t('mail.list.justNow')
  if (diff < 3600) return t('mail.list.minutesAgo', { count: Math.floor(diff / 60) })
  if (diff < 86_400) return t('mail.list.hoursAgo', { count: Math.floor(diff / 3600) })
  if (diff < 7 * 86_400) return t('mail.list.daysAgo', { count: Math.floor(diff / 86_400) })
  const date = new Date(ms)
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`
}

function roleLabel(role: string): string {
  const key = ROLE_LABEL_KEYS[role]
  return key ? t(key) : role
}

function selectionTitle(selection: MailSelection): string {
  if (selection.category) return t(`mail.smart.${selection.category}`)
  if (!selection.accountId && selection.folderRole === 'inbox') return t('mail.sidebar.viewInbox')
  return roleLabel(selection.folderRole)
}

function senderName(message: MessageSummary): string {
  return message.from_name || message.from_address || t('mail.list.unknownSender')
}

/** 去重后的邮件可能同时出现在多个邮箱/文件夹，用颜色胶囊逐条标出（邮箱颜色点保留）。 */
function LocationPills({ message, accounts }: { message: MessageSummary; accounts: Account[] }) {
  const locations = message.locations ?? []
  if (locations.length === 0) return null
  return (
    <span className="flex flex-wrap items-center gap-1">
      {locations.map((location) => {
        const account = accounts.find((item) => item.id === location.account_id)
        const label = account?.display_name || account?.email_address || location.account_id
        return (
          <span key={`${location.account_id}:${location.folder_id}`}
            data-testid="location-pill"
            className="inline-flex items-center gap-1 rounded-sm bg-muted px-1.5 py-0.5 text-[11px] leading-4 text-muted-foreground">
            <span aria-hidden="true" className="h-1.5 w-1.5 rounded-full"
              style={{ backgroundColor: account?.color ?? 'hsl(var(--faint))' }} />
            {label} · {roleLabel(location.folder_role)}
          </span>
        )
      })}
    </span>
  )
}

interface RowProps {
  message: MessageSummary
  accounts: Account[]
  active: boolean
  onSelect: () => void
  onOpenContextMenu: (message: MessageSummary, point: { x: number; y: number }) => void
}

/** 列表行：≥68px，未读加粗 + 墨蓝圆点，选中 `--selected` 底 + 左侧 2px 墨蓝竖条，悬停 `--muted` 底。 */
function MessageRow({ message, accounts, active, onSelect, onOpenContextMenu }: RowProps) {
  const threadCount = message.thread_count ?? 0
  const unread = !message.is_read
  const touchTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const touchOriginRef = useRef<{ x: number; y: number } | null>(null)
  const longPressedRef = useRef(false)

  const clearTouchTimer = () => {
    if (touchTimerRef.current !== null) {
      clearTimeout(touchTimerRef.current)
      touchTimerRef.current = null
    }
  }

  useEffect(() => () => clearTouchTimer(), [])

  const handleContextMenu = (event: MouseEvent<HTMLButtonElement>) => {
    if (!isContextMenuAllowed(message)) return
    event.preventDefault()
    onOpenContextMenu(message, { x: event.clientX, y: event.clientY })
  }

  const handleTouchStart = (event: TouchEvent<HTMLButtonElement>) => {
    if (!isContextMenuAllowed(message)) return
    const touch = event.touches[0]
    if (!touch) return
    longPressedRef.current = false
    const origin = { x: touch.clientX, y: touch.clientY }
    touchOriginRef.current = origin
    clearTouchTimer()
    touchTimerRef.current = setTimeout(() => {
      touchTimerRef.current = null
      longPressedRef.current = true
      onOpenContextMenu(message, origin)
    }, 500)
  }

  const handleTouchMove = (event: TouchEvent<HTMLButtonElement>) => {
    const origin = touchOriginRef.current
    const touch = event.touches[0]
    if (!origin || !touch) return
    if (Math.hypot(touch.clientX - origin.x, touch.clientY - origin.y) > 10) {
      clearTouchTimer()
    }
  }

  const handleKeyDown = (event: KeyboardEvent<HTMLButtonElement>) => {
    if ((event.shiftKey && event.key === 'F10') || event.key === 'ContextMenu') {
      if (!isContextMenuAllowed(message)) return
      event.preventDefault()
      const rect = event.currentTarget.getBoundingClientRect()
      onOpenContextMenu(message, { x: rect.left, y: rect.bottom })
    }
  }

  const handleClick = () => {
    if (longPressedRef.current) {
      longPressedRef.current = false
      return
    }
    onSelect()
  }

  return (
    <li className="border-b border-border last:border-b-0">
      <button type="button" onClick={handleClick} onContextMenu={handleContextMenu}
        onTouchStart={handleTouchStart} onTouchMove={handleTouchMove}
        onTouchEnd={clearTouchTimer} onTouchCancel={clearTouchTimer}
        onKeyDown={handleKeyDown} aria-pressed={active}
        className={cn(
          'relative grid min-h-[68px] w-full grid-cols-[16px_minmax(0,1fr)_auto] gap-x-2 px-4 py-2.5 text-left font-sans transition-colors duration-150 ease-out focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring',
          active
            ? 'bg-selected before:absolute before:inset-y-0 before:left-0 before:w-0.5 before:rounded-r-sm before:bg-accent'
            : 'hover:bg-muted',
        )}>
        <span
          role={unread ? 'img' : undefined}
          aria-hidden={unread ? undefined : true}
          aria-label={unread ? t('mail.list.unreadDot') : undefined}
          title={unread ? t('mail.list.unreadDot') : undefined}
          data-testid={unread ? 'unread-dot' : undefined}
          className={cn('mt-[7px] h-1.5 w-1.5 rounded-full', unread ? 'bg-accent' : 'bg-transparent')} />
        <span className="min-w-0">
          <span className="flex items-center gap-1.5">
            <span className={cn('truncate text-[13px] leading-5',
              unread ? 'font-bold text-foreground' : 'text-muted-foreground')}>
              {senderName(message)}
            </span>
            {threadCount > 1 ? (
              <Badge variant="secondary" className="shrink-0 rounded-sm px-1 py-0 text-[11px] font-medium tabular-nums">
                [{threadCount}]
              </Badge>
            ) : null}
            {message.has_attachments ? (
              <span title={t('mail.list.hasAttachments')} aria-label={t('mail.list.hasAttachments')}
                role="img" className="shrink-0 text-muted-foreground">
                <Paperclip aria-hidden="true" className="h-3.5 w-3.5" strokeWidth={1.75} />
              </span>
            ) : null}
          </span>
          <span className={cn('mt-px block truncate text-sm leading-5 text-foreground', unread && 'font-bold')}>
            {message.subject || t('mail.list.noSubject')}
          </span>
          <span className="mt-px block truncate text-[13px] leading-5 text-muted-foreground">{message.snippet}</span>
          <span className="mt-1 block">
            <LocationPills message={message} accounts={accounts} />
          </span>
        </span>
        <span className="whitespace-nowrap pt-0.5 text-right text-xs leading-4 tabular-nums text-muted-foreground">
          {relativeTime(message.received_at || message.sent_at)}
        </span>
      </button>
    </li>
  )
}

/** 加载占位：三行与列表行同高的 Skeleton。 */
function ListSkeleton() {
  return (
    <div role="status" aria-label={t('mail.list.loading')} className="divide-y divide-border">
      {[0, 1, 2].map((key) => (
        <div key={key} className="grid min-h-[68px] grid-cols-[16px_minmax(0,1fr)_auto] gap-x-2 px-4 py-2.5">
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

/** 邮件/会话列表：去重摘要、颜色胶囊、会话封数、附件图标与游标分页。 */
export function MessageList({
  client, accounts, selection, searchQuery, remoteSearch, unreadOnly, activeThreadId, onSelectThread,
}: MessageListProps) {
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
  const total = query.data?.pages[0]?.total ?? 0
  const engine = query.data?.pages[0]?.engine
  const prevSelectionRef = useRef(selection)
  const [menuState, setMenuState] = useState<{ message: MessageSummary; point: { x: number; y: number } } | null>(null)
  const [feedback, setFeedback] = useState<MessageContextMenuFeedback | null>(null)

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

  return (
    <section aria-label={t('mail.list.regionLabel')} className="flex min-h-0 flex-1 flex-col bg-card">
      <h2 className="px-4 pt-3 pb-1 text-base font-semibold text-foreground">{selectionTitle(selection)}</h2>
      <header className="flex items-center gap-2 px-4 py-1.5 text-xs text-muted-foreground">
        <span className="tabular-nums">{t('mail.list.total', { count: total })}</span>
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
        <div className="flex flex-col items-center gap-2 px-4 py-12 text-center">
          <Inbox aria-hidden="true" className="h-6 w-6 text-muted-foreground" strokeWidth={1.75} />
          <p className="text-sm text-muted-foreground">{selection.category && !searchQuery ? t('mail.smart.empty') : t('mail.list.empty')}</p>
        </div>
      ) : null}

      <ul className="min-h-0 flex-1 overflow-y-auto border-t border-border">
        {messages.map((message) => (
          <MessageRow key={message.id} message={message} accounts={accounts}
            active={activeThreadId !== null && message.thread_id === activeThreadId}
            onSelect={() => onSelectThread(message.thread_id || message.id)}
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
        <div className="border-t border-border p-2 text-center">
          <Button type="button" variant="outline" size="sm" disabled={query.isFetchingNextPage}
            onClick={() => void query.fetchNextPage()}>
            {query.isFetchingNextPage ? t('mail.list.loadingMore') : t('mail.list.loadMore')}
          </Button>
        </div>
      ) : null}
    </section>
  )
}
