import type { Account, Folder, UnifoldClient } from '@unifold/shared'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useState, type ReactNode } from 'react'
import { RefreshCw } from 'lucide-react'
import { t } from '../appI18n'
import { cn } from '../lib/utils'
import { RollingNumber } from './cult/RollingNumber'
import { ProviderIcon } from './ProviderIcon'
import { Badge } from './ui/badge'
import { Button } from './ui/button'
import type { MailSelection } from './Sidebar'

/** 窑彩账号识别色（最多 4 色，按 accountId 稳定映射）。 */
export const ACCOUNT_DOT_PALETTE = ['#6f8c7a', '#b38c54', '#ae6d58', '#76808a'] as const

export function accountDotColor(accountId: string): string {
  let hash = 0
  for (let i = 0; i < accountId.length; i++) {
    hash = (hash * 31 + accountId.charCodeAt(i)) >>> 0
  }
  return ACCOUNT_DOT_PALETTE[hash % ACCOUNT_DOT_PALETTE.length]!
}

const STATUS_LABEL_KEYS: Record<string, string> = {
  active: 'mail.sidebar.statusActive', syncing: 'mail.sidebar.statusSyncing',
  auth_error: 'mail.sidebar.statusAuthError', network_error: 'mail.sidebar.statusNetworkError',
}
const STATUS_DOTS: Record<string, string> = {
  active: 'bg-success-dot', syncing: 'bg-warning-dot animate-pulse',
  auth_error: 'bg-destructive', network_error: 'bg-warning-dot',
}

/** 内凹暖釉激活槽（10px 圆角 + 顶部内阴影），与主导航同款，不再用旧版左侧竖条。 */
export const ACTIVE_SLOT =
  'bg-selected font-semibold text-foreground shadow-[inset_0_1px_2px_0_rgba(var(--porcelain-shadow-rgb)/0.14)]'

/** 未读计数：暖釉小徽章 + 等宽数字微滚，>99 显示 `99+`。 */
function UnreadBadge({ count }: { count: number }) {
  if (count <= 0) return null
  return (
    <Badge variant="secondary"
      className="ml-auto h-5 min-w-5 justify-center rounded-sm border-transparent bg-muted px-1.5 py-0 text-[11px] font-semibold leading-none text-muted-foreground hover:bg-muted">
      <RollingNumber value={count} />
    </Badge>
  )
}

export interface AccountHeaderProps {
  account: Account
  active?: boolean
  expanded?: boolean
  syncing?: boolean
  unreadCount?: number
  trailing?: ReactNode
  className?: string
  onActivate: () => void
  onRefresh?: () => void
}

/** 邮箱头部（白瓷圆片服务商图标、地址、窑彩点、状态点、未读徽章/刷新/右箭头），桌面与手机共用。 */
export function AccountHeader({
  account, active = false, expanded, syncing = false, unreadCount = 0, trailing, className, onActivate, onRefresh,
}: AccountHeaderProps) {
  const status = account.status || 'active'
  const statusLabel = STATUS_LABEL_KEYS[status] ? t(STATUS_LABEL_KEYS[status]) : status
  const name = account.display_name || account.email_address
  const hasDistinctName = Boolean(account.display_name && account.display_name !== account.email_address)
  const dotColor = accountDotColor(account.id)
  return (
    <div onClick={!onRefresh ? onActivate : undefined} data-active={active || undefined}
      className={cn(
        'group/account relative flex h-11 items-center gap-2.5 rounded-md px-2 transition-[background-color,color,box-shadow] duration-150 ease-out motion-reduce:transition-none',
        active ? ACTIVE_SLOT : 'text-foreground/85 hover:bg-muted hover:text-foreground',
        className,
      )}>
      <span className="shrink-0"><ProviderIcon email={account.email_address} size={28} /></span>
      <span aria-hidden="true" data-testid={`account-dot-${account.id}`}
        className="h-1.5 w-1.5 shrink-0 rounded-full" style={{ backgroundColor: dotColor }} />
      <button type="button" aria-label={account.email_address} aria-expanded={expanded} aria-pressed={active || undefined} title={name}
        onClick={(e) => { if (!onRefresh) e.stopPropagation(); onActivate() }}
        className="min-w-0 flex-1 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
        {hasDistinctName ? (
          <>
            <span className="block truncate text-[12.5px] font-medium leading-[1.2] text-foreground">{account.display_name}</span>
            <span className="block truncate text-[11px] leading-[1.2] text-muted-foreground">{account.email_address}</span>
          </>
        ) : (
          <span className="block truncate text-[12.5px] leading-[18px] text-foreground">{account.email_address}</span>
        )}
      </button>
      <span className={`h-2 w-2 shrink-0 rounded-full ${STATUS_DOTS[status] ?? 'bg-faint'}`}
        role="img" aria-label={t('mail.sidebar.syncStatus', { status: statusLabel })} title={statusLabel} />
      <UnreadBadge count={unreadCount} />
      {onRefresh ? (
        <Button type="button" variant="ghost" size="icon"
          className="h-7 w-7 lg:opacity-0 lg:transition-opacity lg:group-hover/account:opacity-100 lg:focus-visible:opacity-100"
          aria-label={t('mail.sidebar.refreshAccount', { name })} title={t('mail.sidebar.refresh')}
          disabled={syncing} onClick={onRefresh}>
          <RefreshCw aria-hidden="true" strokeWidth={1.75} className={syncing ? 'animate-spin' : undefined} />
        </Button>
      ) : null}
      {trailing}
    </div>
  )
}

/** 单个邮箱：只占一行，点整行切到该邮箱收件箱，保留同步状态、未读数与手动刷新。 */
export function AccountSection({ client, account, selection, onSelect }: {
  client: UnifoldClient; account: Account; selection: MailSelection; onSelect: (selection: MailSelection) => void
}) {
  const queryClient = useQueryClient()
  const [notice, setNotice] = useState<string | null>(null)
  const folders = useQuery({
    queryKey: ['folders', account.id],
    queryFn: () => client.listFolders(account.id),
    staleTime: 30_000,
  })
  const sync = useMutation({
    mutationFn: () => client.syncAccount(account.id),
    onSuccess: () => {
      setNotice(t('mail.sidebar.syncDone'))
      void queryClient.invalidateQueries({ queryKey: ['folders', account.id] })
      void queryClient.invalidateQueries({ queryKey: ['messages'] })
    },
    onError: () => setNotice(t('mail.sidebar.syncFailed')),
  })
  const list: Folder[] = folders.data?.folders ?? []
  const inboxFolder = list.find((f) => f.role === 'inbox')

  return (
    <div>
      <AccountHeader
        account={account}
        active={selection.accountId === account.id}
        syncing={sync.isPending}
        unreadCount={inboxFolder?.unread_count ?? 0}
        onActivate={() => onSelect({ accountId: account.id, folderRole: 'inbox', folderId: inboxFolder?.id ?? '' })}
        onRefresh={() => { setNotice(null); sync.mutate() }}
      />
      {notice ? <p role="status" className="px-2 pb-1 text-xs text-muted-foreground">{notice}</p> : null}
    </div>
  )
}
