import type { Account, Folder, UnifoldClient } from '@unifold/shared'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useState, type ReactNode } from 'react'
import { Archive, Bookmark, ChevronDown, ChevronRight, FileText, Folder as FolderIcon, Inbox, KeyRound, Receipt, RefreshCw, Send, ShieldAlert, SquarePen, Star, Tag, Trash2, type LucideIcon } from 'lucide-react'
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
  { role: 'codes', labelKey: 'mail.codes.title' },
] as const

export type SmartCategory = 'important' | 'promo' | 'billing'

export const SMART_CATEGORIES: ReadonlyArray<{ category: SmartCategory; labelKey: string; icon: LucideIcon }> = [
  { category: 'important', labelKey: 'mail.smart.important', icon: Bookmark },
  { category: 'promo', labelKey: 'mail.smart.promo', icon: Tag },
  { category: 'billing', labelKey: 'mail.smart.billing', icon: Receipt },
]

export type AggregateRole = (typeof AGGREGATE_VIEWS)[number]['role']

/**
 * 应用外壳左侧栏里给邮箱导航预留的挂载点 id：App.tsx 渲染这个空容器，收件箱经 portal 把 Sidebar 放进去，
 * 与设计稿同一列（侧栏 288 · 列表 400 · 阅读区）。
 */
export const MAIL_SIDEBAR_SLOT_ID = 'unifold-mail-sidebar-slot'

/** 当前选中的视图：聚合视图只带角色，单邮箱视图可再指定具体文件夹。 */
export interface MailSelection { accountId: string; folderRole: string; folderId: string; category?: SmartCategory }

export interface SidebarProps {
  client: UnifoldClient; accounts: Account[]; selection: MailSelection; onSelect: (selection: MailSelection) => void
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

const FOLDER_ROLE_KEYS: Record<string, string> = {
  inbox: 'mail.list.roleInbox', sent: 'mail.list.roleSent', drafts: 'mail.list.roleDrafts',
  trash: 'mail.list.roleTrash', junk: 'mail.list.roleJunk', archive: 'mail.list.roleArchive',
  all: 'mail.list.roleAll', important: 'mail.list.roleImportant', starred: 'mail.list.roleStarred',
}

function folderLabel(folder: Folder): string {
  const key = FOLDER_ROLE_KEYS[folder.role]
  return key ? t(key) : (folder.display_name || folder.remote_name)
}

/** 侧栏导航行 32px；选中为 `--selected` 底 + 左侧 2px 墨蓝竖条（上下各留 4px），悬停 `--muted` 底。 */
function rowClass(active: boolean): string {
  return cn(
    'relative flex h-8 w-full items-center gap-2.5 rounded-md px-2 text-left text-[13px] text-foreground transition-colors duration-150 ease-out focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
    active
      ? 'bg-selected font-bold before:absolute before:inset-y-1 before:left-0 before:w-0.5 before:rounded-r-sm before:bg-accent'
      : 'hover:bg-muted',
  )
}

function isSelected(selection: MailSelection, accountId: string, folderRole: string, folderId = '', category?: SmartCategory): boolean {
  return selection.accountId === accountId && selection.folderRole === folderRole && selection.folderId === folderId && selection.category === category
}

function RoleIcon({ role }: { role: string }) {
  const Icon = ROLE_ICONS[role] ?? FolderIcon
  return <Icon aria-hidden="true" className="h-4 w-4 shrink-0" strokeWidth={1.75} />
}

function UnreadBadge({ count }: { count: number }) {
  if (count <= 0) return null
  return (
    <Badge variant="secondary" className="ml-auto rounded-sm px-1.5 py-0 text-xs font-semibold tabular-nums">
      {count > 99 ? '99+' : count}
    </Badge>
  )
}

function SectionHeading({ title, listId, collapsed, onToggle }: {
  title: string; listId: string; collapsed: boolean; onToggle: () => void
}) {
  const label = t(collapsed ? 'mail.sidebar.expandSection' : 'mail.sidebar.collapseSection', { name: title })
  return (
    <h2 className="flex h-6 items-center justify-between px-2 pb-1 text-xs font-normal text-muted-foreground">
      <button type="button" onClick={onToggle}
        className="min-w-0 flex-1 truncate text-left hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
        {title}
      </button>
      <Button type="button" variant="ghost" size="icon" className="h-6 w-6 shrink-0"
        aria-expanded={!collapsed} aria-controls={listId} aria-label={label} title={label} onClick={onToggle}>
        {collapsed ? <ChevronRight aria-hidden="true" className="h-4 w-4" strokeWidth={1.75} /> : <ChevronDown aria-hidden="true" className="h-4 w-4" strokeWidth={1.75} />}
      </Button>
    </h2>
  )
}

export interface FolderRowProps {
  folder: Folder
  active: boolean
  onSelect: () => void
  className?: string
  trailing?: ReactNode
}

/** 单个文件夹行（图标、名称与未读徽章），手机文件夹页复用。 */
export function FolderRow({ folder, active, onSelect, className, trailing }: FolderRowProps) {
  return (
    <button type="button" className={cn(rowClass(active), className)} aria-pressed={active} onClick={onSelect}>
      <RoleIcon role={folder.role} />
      <span className="min-w-0 flex-1 truncate">{folderLabel(folder)}</span>
      <UnreadBadge count={folder.unread_count} />
      {trailing}
    </button>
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
  return (
    <div onClick={!onRefresh ? onActivate : undefined}
      className={cn(
        'relative flex h-11 items-center gap-2.5 rounded-md px-2 transition-colors duration-150 ease-out',
        active
          ? 'bg-selected font-semibold before:absolute before:inset-y-1 before:left-0 before:w-0.5 before:rounded-r-sm before:bg-accent'
          : 'hover:bg-muted',
        className,
      )}>
      <ProviderIcon email={account.email_address} size={28} />
      <button type="button" aria-expanded={expanded} aria-pressed={active || undefined} title={name}
        onClick={(e) => { if (!onRefresh) e.stopPropagation(); onActivate() }}
        className="min-w-0 flex-1 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
        <span className="block truncate text-[13px] leading-[18px] text-foreground">{account.email_address}</span>
      </button>
      <span aria-hidden="true" data-testid={`account-dot-${account.id}`}
        className="h-1.5 w-1.5 shrink-0 rounded-full" style={{ backgroundColor: account.color }} />
      <span className={`h-2 w-2 shrink-0 rounded-full ${STATUS_DOTS[status] ?? 'bg-faint'}`}
        role="img" aria-label={t('mail.sidebar.syncStatus', { status: statusLabel })} title={statusLabel} />
      <UnreadBadge count={unreadCount} />
      {onRefresh ? (
        <Button type="button" variant="ghost" size="icon" className="h-7 w-7"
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
export function Sidebar({ client, accounts, selection, onSelect }: SidebarProps) {
  const { isCollapsed, toggle } = useCollapsedSections()
  const { aggregateIds, accountIds, saveAggregate, saveAccounts, aggregateError, accountsError } = useSidebarOrder(client)
  const orderedViews = applyOrder(AGGREGATE_VIEWS, aggregateIds, (v) => v.role)
  const orderedAccounts = applyOrder(accounts, accountIds, (a) => a.id)
  const aggregateCollapsed = isCollapsed('aggregate')
  const smartCollapsed = isCollapsed('smart')
  const accountsCollapsed = isCollapsed('accounts')
  return (
    <nav aria-label={t('mail.sidebar.navLabel')} className="min-h-0 flex-1">
      <ScrollArea className="h-full [&_[data-radix-scroll-area-viewport]>div]:!block">
        <div className="space-y-3 pr-2">
          <Button type="button" onClick={() => useCompose.getState().openCompose('new')}
            className="w-full justify-start gap-2 bg-[var(--compose)] text-[var(--compose-foreground)] hover:opacity-90">
            <SquarePen aria-hidden="true" className="h-4 w-4 shrink-0" strokeWidth={1.75} />
            <span>{t('compose.title.new')}</span>
          </Button>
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
                        <RoleIcon role={view.role} />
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
                {SMART_CATEGORIES.map((item) => {
                  const active = isSelected(selection, 'all', '', '', item.category)
                  const Icon = item.icon
                  return (
                    <li key={item.category}>
                      <button type="button" className={rowClass(active)} aria-pressed={active}
                        onClick={() => onSelect({ accountId: 'all', folderRole: '', folderId: '', category: item.category })}>
                        <Icon aria-hidden="true" className="h-4 w-4 shrink-0" strokeWidth={1.75} />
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
      </ScrollArea>
    </nav>
  )
}
