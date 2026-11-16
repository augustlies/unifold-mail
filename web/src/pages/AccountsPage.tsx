import {
  UnifoldApiError, type Account, type PatchAccountRequest, type UnifoldClient,
} from '@unifold/shared'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Loader2, MailPlus, Plus } from 'lucide-react'
import { useState } from 'react'
import { t } from '../appI18n'
import { ACCOUNT_COLORS, AddAccountModal } from '../components/AddAccountModal'
import { ProviderIcon } from '../components/ProviderIcon'
import { Alert } from '../components/ui/alert'
import { Badge } from '../components/ui/badge'
import { Button } from '../components/ui/button'
import { Card } from '../components/ui/card'
import { Input } from '../components/ui/input'
import { Label } from '../components/ui/label'
import { Skeleton } from '../components/ui/skeleton'
import { Switch } from '../components/ui/switch'

export interface AccountsPageProps {
  client: UnifoldClient
  username: string | null
  onSignOut: () => Promise<void>
}

/** 服务商代码 → 词典 key（图标改由 `ProviderIcon` 按邮箱域名绘制）。 */
const PROVIDERS: Record<string, string> = {
  netease: 'accounts.provider.netease', qq: 'accounts.provider.qq',
  gmail: 'accounts.provider.gmail', outlook: 'accounts.provider.outlook',
  icloud: 'accounts.provider.icloud', aliyun: 'accounts.provider.aliyun',
  tencent_exmail: 'accounts.provider.tencentExmail',
  netease_qiye: 'accounts.provider.neteaseQiye', custom: 'accounts.provider.custom',
}

const STATUS_LABEL_KEYS: Record<string, string> = {
  active: 'accounts.status.active', syncing: 'accounts.status.syncing',
  auth_error: 'accounts.status.authError', network_error: 'accounts.status.networkError',
}
/** 状态 → Badge 外观：正常龙泉绿、网络异常琥珀、授权失效钧红（浅釉底同色字）、同步中中性；圆点只作辅助。 */
const STATUS_STYLES: Record<string, { variant: 'success' | 'warning' | 'secondary'; badge: string; dot: string }> = {
  active: { variant: 'success', badge: '', dot: 'bg-success-dot' },
  syncing: { variant: 'secondary', badge: 'text-muted-foreground', dot: 'bg-faint' },
  auth_error: { variant: 'secondary', badge: 'bg-destructive-soft text-destructive', dot: 'bg-destructive' },
  network_error: { variant: 'warning', badge: '', dot: 'bg-warning-dot' },
}
const FALLBACK_STATUS = STATUS_STYLES.syncing!

/**
 * 行内编辑区的内凹暖釉槽：层级只靠上方一道柔和分隔线与内凹暖底表达，
 * 绝不再套一层带阴影的子卡片（白瓷改版「禁止卡片套卡片」）。
 */
const editSlot =
  'space-y-4 rounded-md border border-porcelain-rim/70 bg-muted/55 p-4 [box-shadow:inset_0_1px_2px_0_rgb(var(--porcelain-shadow-rgb)/0.06)]'

function syncLabel(days: number): string {
  return days === 0 ? t('accounts.sync.all') : t('accounts.sync.recentDays', { days })
}

function describeError(error: unknown): string {
  if (error instanceof UnifoldApiError) {
    if (error.status === 401) return t('errors.invalidCredentials')
    return error.message
  }
  return t('errors.network')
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
    <form className="mt-4 border-t border-border/70 pt-4"
      onSubmit={(event) => {
        event.preventDefault()
        save.mutate({
          display_name: displayName.trim() || account.email_address,
          color, receive_only: receiveOnly, sync_enabled: syncEnabled,
        })
      }}>
      <div className={editSlot}>
        {error ? <Alert variant="destructive">{error}</Alert> : null}
        <div className="grid gap-4 sm:grid-cols-2">
          <div className="space-y-1.5">
            <Label htmlFor={`name-${account.id}`}>{t('accounts.edit.displayName')}</Label>
            <Input id={`name-${account.id}`} value={displayName}
              onChange={(event) => setDisplayName(event.target.value)} />
          </div>
          <div className="space-y-1.5">
            <span className="text-sm font-medium leading-none">{t('accounts.edit.colorLabel')}</span>
            <div className="flex flex-wrap gap-2 pt-1.5">
              {ACCOUNT_COLORS.map((item) => (
                <button key={item} type="button" aria-pressed={color === item}
                  aria-label={t('accounts.edit.colorOption', { color: item })}
                  onClick={() => setColor(item)} style={{ backgroundColor: item }}
                  className={`h-6 w-6 rounded-full transition-shadow focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 ${color === item
                    ? 'ring-2 ring-foreground ring-offset-2 ring-offset-muted' : ''}`} />
              ))}
            </div>
          </div>
        </div>
        <div className="flex flex-wrap gap-6 text-sm">
          <div className="flex items-center gap-2">
            <Switch id={`receive-only-${account.id}`} checked={receiveOnly} onCheckedChange={setReceiveOnly} />
            <Label htmlFor={`receive-only-${account.id}`} className="font-normal">{t('accounts.edit.receiveOnly')}</Label>
          </div>
          <div className="flex items-center gap-2">
            <Switch id={`sync-enabled-${account.id}`} checked={syncEnabled} onCheckedChange={setSyncEnabled} />
            <Label htmlFor={`sync-enabled-${account.id}`} className="font-normal">{t('accounts.edit.syncEnabled')}</Label>
          </div>
        </div>
        <div className="flex justify-end gap-2">
          <Button type="button" variant="outline" onClick={onCancel}>{t('accounts.edit.cancel')}</Button>
          <Button type="submit" disabled={save.isPending}>
            {save.isPending ? <Loader2 aria-hidden="true" strokeWidth={1.75} className="animate-spin" /> : null}
            {save.isPending ? t('accounts.edit.saving') : t('accounts.edit.save')}
          </Button>
        </div>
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
  const providerName = t(PROVIDERS[account.provider_code] ?? 'accounts.provider.custom')
  const status = account.status || 'active'
  const look = STATUS_STYLES[status] ?? FALLBACK_STATUS
  return (
    <li>
      <Card className="p-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="flex min-w-0 items-start gap-3">
            <ProviderIcon email={account.email_address} size={32} />
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <span aria-hidden="true" className="h-2 w-2 shrink-0 rounded-full"
                  style={{ backgroundColor: account.color }} />
                <p className="truncate text-sm font-medium text-foreground">
                  {account.display_name || account.email_address}
                </p>
                <Badge variant="secondary" className="font-medium" title={providerName}>{providerName}</Badge>
                {account.receive_only ? (
                  <Badge variant="outline" className="font-medium text-muted-foreground">
                    {t('accounts.card.receiveOnlyBadge')}
                  </Badge>
                ) : null}
              </div>
              <p className="mt-0.5 truncate font-mono text-sm text-muted-foreground">{account.email_address}</p>
              <p className="mt-1 text-xs tabular-nums text-faint">
                {account.imap_host}:{account.imap_port} · {t('accounts.sync.label', { range: syncLabel(account.sync_days) })}
              </p>
              {account.last_error ? (
                <p className="mt-1 text-xs text-destructive" role="status">{account.last_error}</p>
              ) : null}
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Badge variant={look.variant} className={`gap-1.5 font-medium ${look.badge}`}>
              <span aria-hidden="true" className={`h-1.5 w-1.5 rounded-full ${look.dot}`} />
              {STATUS_LABEL_KEYS[status] ? t(STATUS_LABEL_KEYS[status]) : status}
            </Badge>
            <Button type="button" variant="outline" size="sm" onClick={onEdit}>{t('accounts.card.edit')}</Button>
            <Button type="button" variant="outline" size="sm" onClick={onDelete}
              className="text-destructive hover:bg-destructive-soft hover:text-destructive">
              {t('accounts.card.delete')}
            </Button>
          </div>
        </div>
        {editing ? (
          <EditAccountForm client={client} account={account} onSaved={onSaved} onCancel={onCancelEdit} />
        ) : null}
      </Card>
    </li>
  )
}

/** 已绑定邮箱列表：服务商图标、颜色圆点、状态徽章与增删改入口。 */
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
    if (window.confirm(t('accounts.card.deleteConfirm', { email: account.email_address }))) {
      remove.mutate(account.id)
    }
  }

  const list = accounts.data?.accounts ?? []

  return (
    <section className="space-y-6">
      <header className="flex flex-wrap items-start justify-between gap-3">
        <div className="space-y-1.5">
          <h1 className="font-serif text-xl font-bold leading-tight tracking-[.01em] text-foreground">
            {t('accounts.page.title')}
          </h1>
          <p className="text-sm text-muted-foreground">{t('accounts.page.subtitle')}</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {username ? <span className="hidden text-sm text-muted-foreground sm:inline">{username}</span> : null}
          <Button type="button" variant="outline" size="sm" onClick={() => void onSignOut()}>
            {t('accounts.page.signOut')}
          </Button>
          <Button type="button" onClick={() => { setError(null); setAdding(true) }}>
            <Plus aria-hidden="true" strokeWidth={1.75} />
            {t('accounts.page.add')}
          </Button>
        </div>
      </header>

      <p className="text-sm tabular-nums text-muted-foreground">
        {t('accounts.page.boundCount', { count: accounts.data?.total ?? 0 })}
      </p>

      {error ? <Alert variant="destructive">{error}</Alert> : null}
      {accounts.isError ? <Alert variant="destructive">{describeError(accounts.error)}</Alert> : null}

      {accounts.isLoading ? (
        <div role="status" aria-label={t('accounts.page.loading')} className="space-y-3">
          {[0, 1].map((key) => (
            <Card key={key} className="flex items-center gap-3 p-4">
              <Skeleton className="h-8 w-8 rounded-full" />
              <div className="flex-1 space-y-2">
                <Skeleton className="h-3.5 w-1/3" />
                <Skeleton className="h-3 w-1/2" />
              </div>
            </Card>
          ))}
        </div>
      ) : null}

      {!accounts.isLoading && !accounts.isError && list.length === 0 ? (
        <Card className="flex flex-col items-center px-6 py-12 text-center">
          <span className="mb-1 grid h-11 w-11 place-items-center rounded-full bg-muted text-muted-foreground shadow-porcelain-btn">
            <MailPlus aria-hidden="true" size={24} strokeWidth={1.75} />
          </span>
          <p className="mt-3 text-sm font-medium text-foreground">{t('accounts.page.emptyTitle')}</p>
          <p className="mt-1 text-sm text-muted-foreground">{t('accounts.page.emptyHint')}</p>
        </Card>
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
