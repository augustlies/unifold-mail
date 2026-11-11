import type { Account, MessageSummary, UnifoldClient } from '@unifold/shared'
import { useInfiniteQuery } from '@tanstack/react-query'
import { t } from '../appI18n'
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
  all: 'mail.list.roleAll', important: 'mail.list.roleImportant', custom: 'mail.list.roleCustom',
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

function senderName(message: MessageSummary): string {
  return message.from_name || message.from_address || t('mail.list.unknownSender')
}

/** 去重后的邮件可能同时出现在多个邮箱/文件夹，用颜色胶囊逐条标出。 */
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
            className="inline-flex items-center gap-1 rounded-full bg-slate-100 px-1.5 py-0.5 text-[11px] text-slate-600">
            <span aria-hidden="true" className="h-1.5 w-1.5 rounded-full"
              style={{ backgroundColor: account?.color ?? '#94a3b8' }} />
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
}

function MessageRow({ message, accounts, active, onSelect }: RowProps) {
  const threadCount = message.thread_count ?? 0
  return (
    <li>
      <button type="button" onClick={onSelect} aria-pressed={active}
        className={`w-full border-b border-slate-100 px-3 py-2.5 text-left transition ${
          active ? 'bg-indigo-50' : 'hover:bg-slate-50'
        }`}>
        <div className="flex items-baseline gap-2">
          <span className={message.is_read ? 'truncate text-sm text-slate-600' : 'truncate text-sm font-semibold text-slate-900'}>
            {senderName(message)}
          </span>
          {threadCount > 1 ? (
            <span className="shrink-0 rounded bg-slate-200 px-1 text-[11px] font-medium text-slate-700">
              [{threadCount}]
            </span>
          ) : null}
          {message.has_attachments ? (
            <span title={t('mail.list.hasAttachments')} aria-label={t('mail.list.hasAttachments')}
              className="shrink-0 text-xs text-slate-400">📎</span>
          ) : null}
          <span className="ml-auto shrink-0 text-xs text-slate-400">
            {relativeTime(message.received_at || message.sent_at)}
          </span>
        </div>
        <p className="mt-0.5 truncate text-sm text-slate-800">
          {message.subject || t('mail.list.noSubject')}
        </p>
        <p className="mt-0.5 line-clamp-2 text-xs leading-relaxed text-slate-500">{message.snippet}</p>
        <div className="mt-1">
          <LocationPills message={message} accounts={accounts} />
        </div>
      </button>
    </li>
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

  return (
    <section aria-label={t('mail.list.regionLabel')}
      className="flex min-h-0 flex-col rounded-xl border border-slate-200 bg-white shadow-sm">
      <header className="flex items-center gap-2 border-b border-slate-200 px-3 py-2 text-xs text-slate-500">
        <span>{t('mail.list.total', { count: total })}</span>
        {searchQuery ? <span>{t('mail.list.searching', { query: searchQuery })}</span> : null}
        {engine ? <span>{t('mail.list.engine', { engine })}</span> : null}
        {remoteSearch ? <span>{t('mail.list.remote')}</span> : null}
      </header>

      {query.isLoading ? (
        <p className="px-3 py-6 text-sm text-slate-500">{t('mail.list.loading')}</p>
      ) : null}
      {query.isError ? (
        <p role="alert" className="px-3 py-6 text-sm text-red-600">{t('mail.list.loadFailed')}</p>
      ) : null}
      {!query.isLoading && !query.isError && messages.length === 0 ? (
        <p className="px-3 py-10 text-center text-sm text-slate-500">{t('mail.list.empty')}</p>
      ) : null}

      <ul className="min-h-0 flex-1 overflow-y-auto">
        {messages.map((message) => (
          <MessageRow key={message.id} message={message} accounts={accounts}
            active={activeThreadId !== null && message.thread_id === activeThreadId}
            onSelect={() => onSelectThread(message.thread_id || message.id)} />
        ))}
      </ul>

      {query.hasNextPage ? (
        <div className="border-t border-slate-200 p-2 text-center">
          <button type="button" disabled={query.isFetchingNextPage}
            className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm text-slate-700 transition hover:bg-slate-50 disabled:opacity-60"
            onClick={() => void query.fetchNextPage()}>
            {query.isFetchingNextPage ? t('mail.list.loadingMore') : t('mail.list.loadMore')}
          </button>
        </div>
      ) : null}
    </section>
  )
}
