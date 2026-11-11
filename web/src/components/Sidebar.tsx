import type { Account, Folder, UnifoldClient } from '@unifold/shared'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'
import { t } from '../appI18n'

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

export type AggregateRole = (typeof AGGREGATE_VIEWS)[number]['role']

/** 当前选中的视图：聚合视图只带角色，单邮箱视图可再指定具体文件夹。 */
export interface MailSelection {
  accountId: string
  folderRole: string
  folderId: string
}

export interface SidebarProps {
  client: UnifoldClient
  accounts: Account[]
  selection: MailSelection
  onSelect: (selection: MailSelection) => void
}

const STATUS_LABEL_KEYS: Record<string, string> = {
  active: 'mail.sidebar.statusActive',
  syncing: 'mail.sidebar.statusSyncing',
  auth_error: 'mail.sidebar.statusAuthError',
  network_error: 'mail.sidebar.statusNetworkError',
}
const STATUS_DOTS: Record<string, string> = {
  active: 'bg-emerald-500', syncing: 'bg-sky-500 animate-pulse',
  auth_error: 'bg-red-500', network_error: 'bg-amber-500',
}

const rowBase = 'flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-sm transition'
const rowIdle = `${rowBase} text-slate-600 hover:bg-slate-100`
const rowActive = `${rowBase} bg-indigo-50 font-medium text-indigo-700`

function isSelected(selection: MailSelection, accountId: string, folderRole: string, folderId = ''): boolean {
  return selection.accountId === accountId
    && selection.folderRole === folderRole
    && selection.folderId === folderId
}

function UnreadBadge({ count }: { count: number }) {
  if (count <= 0) return null
  return (
    <span className="ml-auto rounded-full bg-indigo-100 px-1.5 py-0.5 text-xs font-semibold text-indigo-700">
      {count > 99 ? '99+' : count}
    </span>
  )
}

interface AccountSectionProps {
  client: UnifoldClient
  account: Account
  selection: MailSelection
  onSelect: (selection: MailSelection) => void
}

/** 单个邮箱：颜色圆点、同步状态、手动刷新与文件夹列表。 */
function AccountSection({ client, account, selection, onSelect }: AccountSectionProps) {
  const queryClient = useQueryClient()
  const [open, setOpen] = useState(true)
  const [notice, setNotice] = useState<string | null>(null)

  const folders = useQuery({
    queryKey: ['folders', account.id],
    queryFn: () => client.listFolders(account.id),
    staleTime: 30_000,
  })

  const sync = useMutation({
    mutationFn: () => client.syncAccount(account.id),
    onSuccess: (payload) => {
      setNotice(payload.message || t('mail.sidebar.syncDone'))
      void queryClient.invalidateQueries({ queryKey: ['folders', account.id] })
      void queryClient.invalidateQueries({ queryKey: ['messages'] })
    },
    onError: () => setNotice(t('mail.sidebar.syncFailed')),
  })

  const status = account.status || 'active'
  const statusLabel = STATUS_LABEL_KEYS[status] ? t(STATUS_LABEL_KEYS[status]) : status
  const name = account.display_name || account.email_address
  const list: Folder[] = folders.data?.folders ?? []

  return (
    <li className="rounded-lg border border-slate-200 bg-white/60 p-1.5">
      <div className="flex items-center gap-2 px-1 py-1">
        <span aria-hidden="true" data-testid={`account-dot-${account.id}`}
          className="h-2.5 w-2.5 shrink-0 rounded-full" style={{ backgroundColor: account.color }} />
        <button type="button" className="min-w-0 flex-1 truncate text-left text-sm font-medium text-slate-800"
          aria-expanded={open} onClick={() => setOpen((value) => !value)}>
          {name}
        </button>
        <span className={`h-2 w-2 shrink-0 rounded-full ${STATUS_DOTS[status] ?? 'bg-slate-400'}`}
          role="img" aria-label={t('mail.sidebar.syncStatus', { status: statusLabel })}
          title={statusLabel} />
        <button type="button" aria-label={t('mail.sidebar.refreshAccount', { name })} disabled={sync.isPending}
          className="rounded-md border border-slate-300 bg-white px-1.5 py-0.5 text-xs text-slate-600 transition hover:bg-slate-50 disabled:opacity-60"
          onClick={() => { setNotice(null); sync.mutate() }}>
          {sync.isPending ? t('mail.sidebar.refreshing') : t('mail.sidebar.refresh')}
        </button>
      </div>

      {notice ? <p role="status" className="px-1 pb-1 text-xs text-slate-500">{notice}</p> : null}
      {folders.isError ? (
        <p role="alert" className="px-1 pb-1 text-xs text-red-600">{t('mail.sidebar.foldersLoadFailed')}</p>
      ) : null}

      {open ? (
        <ul className="space-y-0.5">
          {list.map((folder) => (
            <li key={folder.id}>
              <button type="button"
                className={isSelected(selection, account.id, folder.role, folder.id) ? rowActive : rowIdle}
                aria-pressed={isSelected(selection, account.id, folder.role, folder.id)}
                onClick={() => onSelect({ accountId: account.id, folderRole: folder.role, folderId: folder.id })}>
                <span className="truncate">{folder.display_name || folder.remote_name}</span>
                {folder.sync_enabled ? null : (
                  <span className="rounded bg-slate-100 px-1 text-[10px] text-slate-500">
                    {t('mail.sidebar.notSynced')}
                  </span>
                )}
                <UnreadBadge count={folder.unread_count} />
              </button>
            </li>
          ))}
          {!folders.isLoading && list.length === 0 ? (
            <li className="px-2.5 py-1 text-xs text-slate-400">{t('mail.sidebar.noFolders')}</li>
          ) : null}
        </ul>
      ) : null}
    </li>
  )
}

/** 左侧导航：聚合视图 + 每个邮箱的文件夹树。 */
export function Sidebar({ client, accounts, selection, onSelect }: SidebarProps) {
  return (
    <nav aria-label={t('mail.sidebar.navLabel')} className="space-y-4">
      <section>
        <h2 className="px-2 pb-1 text-xs font-semibold uppercase tracking-wide text-slate-400">
          {t('mail.sidebar.aggregateHeading')}
        </h2>
        <ul className="space-y-0.5">
          {AGGREGATE_VIEWS.map((view) => (
            <li key={view.role}>
              <button type="button"
                className={isSelected(selection, 'all', view.role) ? rowActive : rowIdle}
                aria-pressed={isSelected(selection, 'all', view.role)}
                onClick={() => onSelect({ accountId: 'all', folderRole: view.role, folderId: '' })}>
                <span className="truncate">{t(view.labelKey)}</span>
                <span className="ml-auto text-xs text-slate-400">{view.role}</span>
              </button>
            </li>
          ))}
        </ul>
      </section>

      <section>
        <h2 className="px-2 pb-1 text-xs font-semibold uppercase tracking-wide text-slate-400">
          {t('mail.sidebar.accountsHeading')}
        </h2>
        {accounts.length === 0 ? (
          <p className="px-2 py-1 text-xs text-slate-400">{t('mail.sidebar.noAccounts')}</p>
        ) : (
          <ul className="space-y-1.5">
            {accounts.map((account) => (
              <AccountSection key={account.id} client={client} account={account}
                selection={selection} onSelect={onSelect} />
            ))}
          </ul>
        )}
      </section>
    </nav>
  )
}
