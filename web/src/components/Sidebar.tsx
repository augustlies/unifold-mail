import type { Account, UnifoldClient } from '@unifold/shared'
import { Archive, Bookmark, ChevronDown, ChevronRight, FileText, Folder as FolderIcon, Inbox, KeyRound, Layers, Receipt, Send, ShieldAlert, SquarePen, Star, Tag, Trash2, type LucideIcon } from 'lucide-react'
import { t } from '../appI18n'
import { useCollapsedSections } from '../hooks/useCollapsedSections'
import { useCompose } from '../hooks/useCompose'
import { applyOrder, useSidebarOrder } from '../hooks/useSidebarOrder'
import { cn } from '../lib/utils'
import { ACTIVE_SLOT, AccountSection } from './SidebarAccountRow'
import { SortableList } from './SortableList'
import { Button } from './ui/button'
import { ScrollArea } from './ui/scroll-area'

// 邮箱瓷行与账号识别色拆到 SidebarAccountRow.tsx；这里重导出保持既有引用路径不变。
export { ACCOUNT_DOT_PALETTE, AccountHeader, accountDotColor } from './SidebarAccountRow'
export type { AccountHeaderProps } from './SidebarAccountRow'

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

/** 聚合视图与文件夹角色的 lucide 图标；未知角色回退通用文件夹图标。 */
const ROLE_ICONS: Record<string, LucideIcon> = {
  inbox: Inbox, starred: Star, sent: Send, drafts: FileText,
  archive: Archive, junk: ShieldAlert, trash: Trash2, codes: KeyRound,
}

/** 侧栏导航行 40px；选中为奶卡色块（`--selected` + 顶部内阴影），悬停 `--muted` 底。 */
function rowClass(active: boolean): string {
  return cn(
    'relative flex h-10 w-full items-center gap-3 rounded-md px-3 text-left text-[13.5px] transition-[background-color,color,box-shadow] duration-150 ease-out motion-reduce:transition-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
    active ? ACTIVE_SLOT : 'text-foreground/80 hover:bg-muted hover:text-foreground',
  )
}

function isSelected(selection: MailSelection, accountId: string, folderRole: string, folderId = '', category?: SmartCategory): boolean {
  return selection.accountId === accountId && selection.folderRole === folderRole && selection.folderId === folderId && selection.category === category
}

function RoleIcon({ role, active }: { role: string; active: boolean }) {
  const Icon = ROLE_ICONS[role] ?? FolderIcon
  return <Icon aria-hidden="true" className={cn('h-4 w-4 shrink-0', active ? 'text-foreground' : 'text-muted-foreground')} strokeWidth={1.75} />
}

/** 分组小标题：极弱字色 + 全大写小字距（Claude 的 caption-caps 节奏）；折叠箭头为素圆按钮。 */
function SectionHeading({ title, listId, collapsed, onToggle }: {
  title: string; listId: string; collapsed: boolean; onToggle: () => void
}) {
  const label = t(collapsed ? 'mail.sidebar.expandSection' : 'mail.sidebar.collapseSection', { name: title })
  return (
    <h2 className="flex h-7 items-center justify-between pb-1 pl-3 pr-1 text-[11px] font-medium uppercase tracking-[0.14em] text-faint">
      <button type="button" onClick={onToggle}
        className="min-w-0 flex-1 truncate text-left hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
        {title}
      </button>
      <Button type="button" variant="ghost" size="icon" className="h-6 w-6 shrink-0 rounded-full text-faint hover:bg-muted hover:text-foreground"
        aria-expanded={!collapsed} aria-controls={listId} aria-label={label} title={label} onClick={onToggle}>
        {collapsed ? <ChevronRight aria-hidden="true" className="h-4 w-4" strokeWidth={1.75} /> : <ChevronDown aria-hidden="true" className="h-4 w-4" strokeWidth={1.75} />}
      </Button>
    </h2>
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
        <Button type="button" variant="outline" onClick={() => useCompose.getState().openCompose('new')}
          className="desktop-compose-btn h-10 w-full justify-center gap-2 text-[13.5px] font-medium hover:bg-porcelain-raised">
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
                    <Icon aria-hidden="true" className={cn('h-4 w-4 shrink-0', active ? 'text-foreground' : 'text-muted-foreground')} strokeWidth={1.75} />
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
