import {
  UnifoldApiError, type Account, type PatchAccountRequest, type UnifoldClient,
} from '@unifold/shared'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'
import { ACCOUNT_COLORS, AddAccountModal } from '../components/AddAccountModal'

export interface AccountsPageProps {
  client: UnifoldClient
  username: string | null
  onSignOut: () => Promise<void>
}

const PROVIDERS: Record<string, [string, string]> = {
  netease: ['网易邮箱', '网'], qq: ['QQ 邮箱', 'QQ'], gmail: ['Gmail', 'G'], outlook: ['Outlook', 'O'],
  icloud: ['iCloud', 'i'], aliyun: ['阿里邮箱', '阿'], tencent_exmail: ['腾讯企业邮', '企'],
  netease_qiye: ['网易企业邮', '企'], custom: ['自定义邮箱', '邮'],
}

const STATUS_LABELS: Record<string, string> = {
  active: '正常', syncing: '同步中', auth_error: '授权失效', network_error: '网络异常',
}
const STATUS_STYLES: Record<string, string> = {
  active: 'bg-emerald-50 text-emerald-700 ring-emerald-200',
  syncing: 'bg-sky-50 text-sky-700 ring-sky-200',
  auth_error: 'bg-red-50 text-red-700 ring-red-200',
  network_error: 'bg-amber-50 text-amber-700 ring-amber-200',
}

const primary =
  'inline-flex items-center justify-center rounded-lg bg-indigo-600 px-4 py-2.5 text-sm font-medium text-white shadow-sm transition hover:bg-indigo-500 disabled:cursor-not-allowed disabled:opacity-60'
const secondary =
  'inline-flex items-center justify-center rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm font-medium text-slate-700 shadow-sm transition hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-60'
const input =
  'mt-1 block w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 shadow-sm focus:border-indigo-500 focus:outline-none focus:ring-2 focus:ring-indigo-500/20'

function syncLabel(days: number): string {
  return days === 0 ? '全部邮件' : `最近 ${days} 天`
}

function describeError(error: unknown): string {
  if (error instanceof UnifoldApiError) {
    if (error.status === 401) return '登录状态已过期，请重新登录。'
    return error.message
  }
  return '网络异常，请稍后重试。'
}

interface EditFormProps {
  client: UnifoldClient
  account: Account
  onSaved: () => void
  onCancel: () => void
}

/** 列表内的轻量编辑面板：名称、颜色标签、只收不发与同步开关。 */
function EditAccountForm({ client, account, onSaved, onCancel }: EditFormProps) {
  const [displayName, setDisplayName] = useState(account.display_name)
  const [color, setColor] = useState(account.color)
  const [receiveOnly, setReceiveOnly] = useState(account.receive_only)
  const [syncEnabled, setSyncEnabled] = useState(account.sync_enabled)
  const [error, setError] = useState<string | null>(null)

  const save = useMutation({
    mutationFn: (patch: PatchAccountRequest) => client.updateAccount(account.id, patch),
    onSuccess: () => onSaved(),
    onError: (cause) => setError(describeError(cause)),
  })

  return (
    <form className="mt-4 space-y-3 border-t border-slate-200 pt-4"
      onSubmit={(event) => {
        event.preventDefault()
        save.mutate({
          display_name: displayName.trim() || account.email_address,
          color, receive_only: receiveOnly, sync_enabled: syncEnabled,
        })
      }}>
      {error ? <p role="alert" className="text-sm text-red-600">{error}</p> : null}
      <div className="grid gap-3 sm:grid-cols-2">
        <div>
          <label className="block text-xs font-medium text-slate-600" htmlFor={`name-${account.id}`}>显示名称</label>
          <input id={`name-${account.id}`} value={displayName} className={input}
            onChange={(event) => setDisplayName(event.target.value)} />
        </div>
        <div>
          <span className="block text-xs font-medium text-slate-600">颜色标签</span>
          <div className="mt-2 flex flex-wrap gap-2">
            {ACCOUNT_COLORS.map((item) => (
              <button key={item} type="button" aria-label={`颜色 ${item}`} aria-pressed={color === item}
                onClick={() => setColor(item)} style={{ backgroundColor: item }}
                className={color === item
                  ? 'h-6 w-6 rounded-full ring-2 ring-slate-900 ring-offset-2'
                  : 'h-6 w-6 rounded-full opacity-80'} />
            ))}
          </div>
        </div>
      </div>
      <div className="flex flex-wrap gap-4 text-sm text-slate-700">
        <label className="flex items-center gap-2">
          <input type="checkbox" checked={receiveOnly} onChange={(event) => setReceiveOnly(event.target.checked)} />
          只收不发（Receive Only）
        </label>
        <label className="flex items-center gap-2">
          <input type="checkbox" checked={syncEnabled} onChange={(event) => setSyncEnabled(event.target.checked)} />
          启用自动同步
        </label>
      </div>
      <div className="flex justify-end gap-2">
        <button type="button" className={secondary} onClick={onCancel}>取消</button>
        <button type="submit" className={primary} disabled={save.isPending}>
          {save.isPending ? '正在保存…' : '保存修改'}
        </button>
      </div>
    </form>
  )
}

interface CardProps {
  client: UnifoldClient
  account: Account
  editing: boolean
  onEdit: () => void
  onCancelEdit: () => void
  onDelete: () => void
  onSaved: () => void
}

function AccountCard({ client, account, editing, onEdit, onCancelEdit, onDelete, onSaved }: CardProps) {
  const [providerName, mark] = PROVIDERS[account.provider_code] ?? ['自定义邮箱', '邮']
  const status = account.status || 'active'
  return (
    <li className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex min-w-0 items-start gap-3">
          <span aria-hidden="true" className="mt-1.5 h-3 w-3 shrink-0 rounded-full"
            style={{ backgroundColor: account.color }} />
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <p className="truncate text-sm font-semibold text-slate-900">
                {account.display_name || account.email_address}
              </p>
              <span className="inline-flex items-center gap-1 rounded-md bg-slate-100 px-1.5 py-0.5 text-xs font-medium text-slate-600"
                title={providerName}>
                <span aria-hidden="true" className="font-bold text-indigo-600">{mark}</span>
                {providerName}
              </span>
              {account.receive_only ? (
                <span className="rounded-md bg-slate-100 px-1.5 py-0.5 text-xs text-slate-500">只收不发</span>
              ) : null}
            </div>
            <p className="mt-0.5 truncate text-sm text-slate-500">{account.email_address}</p>
            <p className="mt-1 text-xs text-slate-400">
              {account.imap_host}:{account.imap_port} · 同步 {syncLabel(account.sync_days)}
            </p>
            {account.last_error ? (
              <p className="mt-1 text-xs text-red-600" role="status">{account.last_error}</p>
            ) : null}
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <span className={`rounded-full px-2 py-0.5 text-xs font-medium ring-1 ring-inset ${STATUS_STYLES[status] ?? 'bg-slate-100 text-slate-600 ring-slate-200'}`}>
            {STATUS_LABELS[status] ?? status}
          </span>
          <button type="button" className={secondary} onClick={onEdit}>编辑</button>
          <button type="button" onClick={onDelete}
            className="inline-flex items-center justify-center rounded-lg border border-red-200 bg-white px-3 py-1.5 text-sm font-medium text-red-600 shadow-sm transition hover:bg-red-50">
            删除
          </button>
        </div>
      </div>
      {editing ? (
        <EditAccountForm client={client} account={account} onSaved={onSaved} onCancel={onCancelEdit} />
      ) : null}
    </li>
  )
}

/** 已绑定邮箱列表：颜色圆点、服务商图标、状态徽章与增删改入口。 */
export function AccountsPage({ client, username, onSignOut }: AccountsPageProps) {
  const queryClient = useQueryClient()
  const [adding, setAdding] = useState(false)
  const [editingId, setEditingId] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)

  const accounts = useQuery({
    queryKey: ['accounts'],
    queryFn: () => client.listAccounts(),
    staleTime: 15_000,
  })

  const refresh = () => queryClient.invalidateQueries({ queryKey: ['accounts'] })

  const remove = useMutation({
    mutationFn: (id: string) => client.deleteAccount(id),
    onSuccess: () => {
      setEditingId(null)
      void refresh()
    },
    onError: (cause) => setError(describeError(cause)),
  })

  function confirmDelete(account: Account) {
    if (window.confirm(`确定删除 ${account.email_address} 吗？本地缓存的邮件也会一并清理。`)) {
      remove.mutate(account.id)
    }
  }

  const list = accounts.data?.accounts ?? []

  return (
    <section className="space-y-6">
      <header className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-slate-900">邮箱账号</h1>
          <p className="mt-2 text-sm text-slate-500">
            聚合管理所有已绑定的邮箱，授权码以信封加密保存，可随时修改或移除。
          </p>
        </div>
        <div className="flex items-center gap-3">
          {username ? <span className="hidden text-sm text-slate-500 sm:inline">{username}</span> : null}
          <button type="button" onClick={() => void onSignOut()}
            className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm font-medium text-slate-700 shadow-sm transition hover:bg-slate-50">
            退出登录
          </button>
        </div>
      </header>

      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-sm text-slate-500">已绑定 {accounts.data?.total ?? 0} 个邮箱</p>
        <button type="button" className={primary} onClick={() => { setError(null); setAdding(true) }}>
          添加邮箱
        </button>
      </div>

      {error ? (
        <p role="alert" className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p>
      ) : null}
      {accounts.isError ? (
        <p role="alert" className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">
          {describeError(accounts.error)}
        </p>
      ) : null}

      {accounts.isLoading ? <p className="text-sm text-slate-500">正在加载邮箱…</p> : null}

      {!accounts.isLoading && !accounts.isError && list.length === 0 ? (
        <div className="rounded-xl border border-dashed border-slate-300 bg-white px-6 py-12 text-center">
          <p className="text-sm font-medium text-slate-700">还没有绑定任何邮箱</p>
          <p className="mt-1 text-sm text-slate-500">点击「添加邮箱」，输入地址即可自动发现服务器配置。</p>
        </div>
      ) : null}

      <ul className="space-y-3">
        {list.map((account) => (
          <AccountCard key={account.id} client={client} account={account}
            editing={editingId === account.id}
            onEdit={() => setEditingId(account.id)}
            onCancelEdit={() => setEditingId(null)}
            onDelete={() => confirmDelete(account)}
            onSaved={() => { setEditingId(null); void refresh() }} />
        ))}
      </ul>

      {adding ? (
        <AddAccountModal client={client} open
          onClose={() => setAdding(false)}
          onCreated={() => { setAdding(false); void refresh() }} />
      ) : null}
    </section>
  )
}
