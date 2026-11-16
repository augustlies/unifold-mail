import type { Account, Folder, UnifoldClient } from '@unifold/shared'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useState, type ReactNode } from 'react'
import { Archive, Bookmark, ChevronDown, ChevronRight, FileText, Folder as FolderIcon, Inbox, KeyRound, Layers, Receipt, RefreshCw, Send, ShieldAlert, SquarePen, Star, Tag, Trash2, type LucideIcon } from 'lucide-react'
import { t } from '../appI18n'
import { useCollapsedSections } from '../hooks/useCollapsedSections'
import { useCompose } from '../hooks/useCompose'
import { applyOrder, useSidebarOrder } from '../hooks/useSidebarOrder'
import { cn } from '../lib/utils'
import { ProviderIcon } from './ProviderIcon'
import { SortableList } from './SortableList'
import { Badge } from './ui/badge'
import { Button } from './ui/button'
import { ScrollArea } from './ui/scroll-area'

/** 聚合视图（跨全部邮箱）的角色；`starred` 由后端按星标过滤。 */
export const AGGREGATE_VIEWS = [
  { role: 'inbox', labelKey: 'mail.sidebar.viewInbox' },
  { role: 'starred', labelKey: 'mail.sidebar.viewStarred' },
  { role: 'sent', labelKey: 'mail.sidebar.viewSent' },
  { role: 'drafts', labelKey: 'mail.sidebar.viewDrafts' },
  { role: 'archive', labelKey: 'mail.sidebar.viewArchive' },
  { role: 'junk', labelKey: 'mail.sidebar.viewJunk' },
  { role: 'trash', labelKey: 'mail.sidebar.viewTrash' },
] as const

export type SmartCategory = 'important' | 'promo' | 'billing' | 'otp' | 'other'

/** 智能分类组：前四项与卡片菜单同名同序，验证码仍打开近 24 小时取码页。 */
export const SMART_ENTRIES: ReadonlyArray<{
  key: string; labelKey: string; icon: LucideIcon; category?: SmartCategory; role?: string
}> = [
  { key: 'important', category: 'important', labelKey: 'mail.smart.important', icon: Bookmark },
  { key: 'promo', category: 'promo', labelKey: 'mail.smart.promo', icon: Tag },
  { key: 'billing', category: 'billing', labelKey: 'mail.smart.billing', icon: Receipt },
  { key: 'otp', role: 'codes', labelKey: 'mail.codes.title', icon: KeyRound },
  { key: 'other', category: 'other', labelKey: 'mail.smart.other', icon: Layers },
]

/** v7 低饱和账号识别色点（最多 4 色，按 accountId 稳定映射）。 */
export const ACCOUNT_DOT_PALETTE = ['#6f8c7a', '#b38c54', '#ae6d58', '#76808a'] as const

export function accountDotColor(accountId: string): string {
  let hash = 0
  for (let i = 0; i < accountId.length; i++) {
    hash = (hash * 31 + accountId.charCodeAt(i)) >>> 0
  }
  return ACCOUNT_DOT_PALETTE[hash % ACCOUNT_DOT_PALETTE.length]!
}

/** 当前选中的视图：聚合视图只带角色，单邮箱视图可再指定具体文件夹。 */
export interface MailSelection { accountId: string; folderRole: string; folderId: string; category?: SmartCategory }

export interface SidebarProps {
  client: UnifoldClient
  accounts: Account[]
  selection: MailSelection
  onSelect: (selection: MailSelection) => void
  hideCompose?: boolean
  inlineScroll?: boolean
}

const STATUS_LABEL_KEYS: Record<string, string> = {
  active: 'mail.sidebar.statusActive', syncing: 'mail.sidebar.statusSyncing',
  auth_error: 'mail.sidebar.statusAuthError', network_error: 'mail.sidebar.statusNetworkError',
}
const STATUS_DOTS: Record<string, string> = {
  active: 'bg-success-dot', syncing: 'bg-warning-dot animate-pulse',
  auth_error: 'bg-destructive', network_error: 'bg-warning-dot',
}

/** 聚合视图与文件夹角色的 lucide 图标；未知角色回退通用文件夹图标。 */
const ROLE_ICONS: Record<string, LucideIcon> = {
  inbox: Inbox, starred: Star, sent: Send, drafts: FileText,
  archive: Archive, junk: ShieldAlert, trash: Trash2, codes: KeyRound,
}

/** 侧栏导航行 32px；选中为 `--selected` 底 + 左侧 2px 蓝色竖条（上下各留 4px），悬停 `--muted` 底。 */
function rowClass(active: boolean): string {
  return cn(
    'v7-nav-sub-row relative flex h-8 w-full items-center gap-2.5 rounded-md px-2 text-left text-[13px] transition-colors duration-150 ease-out focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
    active
      ? 'bg-selected font-semibold text-foreground before:absolute before:inset-y-1 before:left-0 before:w-0.5 before:rounded-r-sm before:bg-accent'
      : 'text-foreground/80 hover:bg-muted hover:text-foreground',
  )
}

function isSelected(selection: MailSelection, accountId: string, folderRole: string, folderId = '', category?: SmartCategory): boolean {
  return selection.accountId === accountId && selection.folderRole === folderRole && selection.folderId === folderId && selection.category === category
}

function RoleIcon({ role, active }: { role: string; active: boolean }) {
  const Icon = ROLE_ICONS[role] ?? FolderIcon
  return <Icon aria-hidden="true" className={cn('h-4 w-4 shrink-0', active ? 'text-accent' : 'text-muted-foreground')} strokeWidth={1.75} />
}

function UnreadBadge({ count }: { count: number }) {
  if (count <= 0) return null
  return (
    <Badge variant="secondary" className="v7-account-badge ml-auto rounded-sm px-1.5 py-0 text-xs font-semibold tabular-nums">
      {count > 99 ? '99+' : count}
    </Badge>
  )
}

function SectionHeading({ title, listId, collapsed, onToggle }: {
  title: string; listId: string; collapsed: boolean; onToggle: () => void
}) {
  const label = t(collapsed ? 'mail.sidebar.expandSection' : 'mail.sidebar.collapseSection', { name: title })
  return (
    <h2 className="v7-section-heading flex h-6 items-center justify-between px-2 pb-1 text-[11px] font-medium tracking-wide text-muted-foreground/80">
      <button type="button" onClick={onToggle}
        className="min-w-0 flex-1 truncate text-left hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
        {title}
      </button>
      <Button type="button" variant="ghost" size="icon" className="h-6 w-6 shrink-0 text-muted-foreground/70 hover:text-foreground"
        aria-expanded={!collapsed} aria-controls={listId} aria-label={label} title={label} onClick={onToggle}>
        {collapsed ? <ChevronRight aria-hidden="true" className="h-4 w-4" strokeWidth={1.75} /> : <ChevronDown aria-hidden="true" className="h-4 w-4" strokeWidth={1.75} />}
      </Button>
    </h2>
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

/** 邮箱头部（服务商图标、地址、颜色点、状态点、可选未读徽章/刷新/右箭头），桌面与手机共用。 */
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
        'v7-account-row group/account relative flex h-11 items-center gap-2.5 rounded-md px-2 transition-colors duration-150 ease-out',
        active
          ? 'bg-selected font-semibold text-foreground before:absolute before:inset-y-1 before:left-0 before:w-0.5 before:rounded-r-sm before:bg-accent'
          : 'text-foreground/85 hover:bg-muted hover:text-foreground',
        className,
      )}>
      <span className="v7-provider-icon-wrap shrink-0"><ProviderIcon email={account.email_address} size={28} /></span>
      <span aria-hidden="true" data-testid={`account-dot-${account.id}`}
        className="v7-account-dot h-1.5 w-1.5 shrink-0 rounded-full" style={{ backgroundColor: dotColor }} />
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
function AccountSection({ client, account, selection, onSelect }: {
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

/** 左侧导航：聚合视图 + 每个邮箱一行（服务商图标）及其文件夹树，整体放在 ScrollArea 里。 */
export function Sidebar({ client, accounts, selection, onSelect, hideCompose = false, inlineScroll = false }: SidebarProps) {
  const { isCollapsed, toggle } = useCollapsedSections()
  const { aggregateIds, accountIds, saveAggregate, saveAccounts, aggregateError, accountsError } = useSidebarOrder(client)
  const orderedViews = applyOrder(AGGREGATE_VIEWS, aggregateIds, (v) => v.role)
  const orderedAccounts = applyOrder(accounts, accountIds, (a) => a.id)
  const aggregateCollapsed = isCollapsed('aggregate')
  const smartCollapsed = isCollapsed('smart')
  const accountsCollapsed = isCollapsed('accounts')
  const content = (
    <div className={inlineScroll ? 'space-y-4' : 'space-y-4 pr-2'}>
      {!hideCompose ? (
        <Button type="button" onClick={() => useCompose.getState().openCompose('new')}
          className="desktop-compose-btn v7-compose-btn h-9 w-full justify-center gap-2 bg-[var(--compose)] font-medium text-[var(--compose-foreground)] hover:opacity-95">
          <SquarePen aria-hidden="true" className="h-4 w-4 shrink-0" strokeWidth={1.75} />
          <span>{t('compose.title.new')}</span>
        </Button>
      ) : null}
      <section>
        <SectionHeading title={t('mail.sidebar.aggregateHeading')} listId="sidebar-section-aggregate"
          collapsed={aggregateCollapsed} onToggle={() => toggle('aggregate')} />
        {!aggregateCollapsed ? (
          <div id="sidebar-section-aggregate">
            <SortableList
              items={orderedViews}
              getId={(v) => v.role}
              getName={(v) => t(v.labelKey)}
              onReorder={saveAggregate}
              label={t('mail.sidebar.aggregateHeading')}
              className="space-y-0.5"
              renderItem={(view) => {
                const active = isSelected(selection, 'all', view.role)
                return (
                  <button type="button" className={rowClass(active)} aria-pressed={active}
                    onClick={() => onSelect({ accountId: 'all', folderRole: view.role, folderId: '' })}>
                    <RoleIcon role={view.role} active={active} />
                    <span className="min-w-0 truncate">{t(view.labelKey)}</span>
                  </button>
                )
              }}
            />
            {aggregateError ? <p role="alert" className="px-2 pt-1 text-xs text-destructive">{aggregateError}</p> : null}
          </div>
        ) : null}
      </section>

      <section>
        <SectionHeading title={t('mail.smart.heading')} listId="sidebar-section-smart"
          collapsed={smartCollapsed} onToggle={() => toggle('smart')} />
        {!smartCollapsed ? (
          <ul id="sidebar-section-smart" className="space-y-0.5">
            {SMART_ENTRIES.map((item) => {
              const active = item.role
                ? isSelected(selection, 'all', item.role)
                : isSelected(selection, 'all', '', '', item.category)
              const Icon = item.icon
              return (
                <li key={item.key}>
                  <button type="button" className={rowClass(active)} aria-pressed={active}
                    onClick={() => onSelect(item.role
                      ? { accountId: 'all', folderRole: item.role, folderId: '' }
                      : { accountId: 'all', folderRole: '', folderId: '', category: item.category })}>
                    <Icon aria-hidden="true" className={cn('h-4 w-4 shrink-0', active ? 'text-accent' : 'text-muted-foreground')} strokeWidth={1.75} />
                    <span className="min-w-0 truncate">{t(item.labelKey)}</span>
                  </button>
                </li>
              )
            })}
          </ul>
        ) : null}
      </section>

      <section>
        <SectionHeading title={t('mail.sidebar.accountsHeading')} listId="sidebar-section-accounts"
          collapsed={accountsCollapsed} onToggle={() => toggle('accounts')} />
        {!accountsCollapsed ? (
          accounts.length === 0 ? (
            <p id="sidebar-section-accounts" className="px-2 py-1 text-xs text-faint">{t('mail.sidebar.noAccounts')}</p>
          ) : (
            <div id="sidebar-section-accounts">
              <SortableList
                items={orderedAccounts}
                getId={(a) => a.id}
                getName={(a) => a.display_name || a.email_address}
                onReorder={saveAccounts}
                label={t('mail.sidebar.accountsHeading')}
                className="space-y-0.5"
                renderItem={(account) => (
                  <AccountSection client={client} account={account} selection={selection} onSelect={onSelect} />
                )}
              />
              {accountsError ? <p role="alert" className="px-2 pt-1 text-xs text-destructive">{accountsError}</p> : null}
            </div>
          )
        ) : null}
      </section>
    </div>
  )
  return (
    <nav aria-label={t('mail.sidebar.navLabel')} className={inlineScroll ? 'flex flex-col' : 'min-h-0 flex-1'}>
      {inlineScroll ? content : (
        <ScrollArea className="h-full [&_[data-radix-scroll-area-viewport]>div]:!block">
          {content}
        </ScrollArea>
      )}
    </nav>
  )
}
