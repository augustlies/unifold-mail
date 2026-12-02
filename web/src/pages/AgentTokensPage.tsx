import {
  UnifoldApiError, type AgentPermissionLevel, type AgentToken,
  type CreateAgentTokenInput, type CreateAgentTokenResult, type UnifoldClient,
} from '@unifold/shared'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { KeyRound, Plus } from 'lucide-react'
import { useState } from 'react'
import { t } from '../appI18n'
import { joinDisplayList } from '../lib/listText'
import { CreateTokenModal } from '../components/CreateTokenModal'
import { McpConfigSnippetModal } from '../components/McpConfigSnippetModal'
import { Alert, AlertDescription } from '../components/ui/alert'
import { Badge } from '../components/ui/badge'
import { Button } from '../components/ui/button'
import { Skeleton } from '../components/ui/skeleton'
import {
  Table, TableBody, TableCell, TableHead, TableHeader, TableRow,
} from '../components/ui/table'

export interface AgentTokensPageProps {
  client: UnifoldClient
  /** 放进设置页对话框时为 true：不渲染页面大标题与副标题（对话框已有标题）。 */
  embedded?: boolean
}

/** 令牌列表的 react-query key（设置页「AI 访问令牌」行的计数共用它）。 */
export const TOKENS_KEY = ['agent-tokens'] as const
const ACCOUNTS_KEY = ['accounts'] as const

const PERMISSION_LABEL_KEYS: Record<AgentPermissionLevel, string> = {
  read: 'tokens.permission.read',
  organize: 'tokens.permission.organize',
  send: 'tokens.permission.send',
}
const PERMISSION_HINT_KEYS: Record<AgentPermissionLevel, string> = {
  read: 'tokens.permission.readHint',
  organize: 'tokens.permission.organizeHint',
  send: 'tokens.permission.sendHint',
}
// 三档权限用素雅窑彩徽章区分：只读中性、整理描边、发信琥珀浅釉（提醒这是能代你发信的档位）。
const PERMISSION_VARIANTS: Record<AgentPermissionLevel, 'secondary' | 'outline' | 'warning'> = {
  read: 'secondary',
  organize: 'outline',
  send: 'warning',
}
/** 表格行上下内边距 12px：令牌信息多，行间要留出可扫读的呼吸感。 */
const cellPad = 'px-3 py-3'

function describeError(error: unknown): string {
  if (error instanceof UnifoldApiError) {
    if (error.status === 401) return t('errors.invalidCredentials')
    if (error.status === 403) return t('errors.agentForbiddenTokenAdmin')
    if (error.status === 429) return t('errors.rateLimited')
    return error.message
  }
  return t('errors.network')
}

/** 令牌明文只回传前 12 个字符，界面再补省略号，避免被误当成完整钥匙。 */
function maskPrefix(prefix: string): string {
  return `${prefix}…`
}

function formatTime(ms: number, neverKey: string): string {
  if (!ms) return t(neverKey)
  return new Date(ms).toLocaleString('zh-CN', { hour12: false })
}

/** 邮箱范围：全部邮箱，或每个账号的显示名（没有显示名用地址；账号列表里找不到时才回落到 id）。 */
function accountScope(token: AgentToken, accountNames: ReadonlyMap<string, string>): string {
  if (token.allowed_account_ids.includes('*')) return t('tokens.row.allAccounts')
  return joinDisplayList(token.allowed_account_ids.map((id) => accountNames.get(id) ?? id))
}

function approvalLabel(token: AgentToken): string {
  if (token.require_send_approval) return t('tokens.row.requireApproval')
  return t('tokens.row.autoSend', { count: token.daily_send_limit })
}

interface RowProps {
  token: AgentToken
  accountNames: ReadonlyMap<string, string>
  revoking: boolean
  onRevoke: (token: AgentToken) => void
}

function TokenRow({ token, accountNames, revoking, onRevoke }: RowProps) {
  const revoked = token.revoked_at > 0
  return (
    <TableRow data-testid="agent-token-row" className={revoked ? 'bg-muted/40 opacity-75' : undefined}>
      <TableCell className={`${cellPad} align-top`}>
        <div className="flex flex-wrap items-center gap-2">
          <span className="font-medium text-foreground">{token.name}</span>
          {revoked ? (
            <Badge variant="destructive">{t('tokens.row.revokedBadge')}</Badge>
          ) : null}
        </div>
        <p className="mt-1 font-mono text-xs text-muted-foreground" title={t('tokens.row.prefixTitle')}>
          {maskPrefix(token.token_prefix)}
        </p>
      </TableCell>
      <TableCell className={`${cellPad} whitespace-nowrap align-top`}>
        <Badge
          className="whitespace-nowrap"
          variant={PERMISSION_VARIANTS[token.permission_level]}
          title={t(PERMISSION_HINT_KEYS[token.permission_level])}
        >
          {t(PERMISSION_LABEL_KEYS[token.permission_level])}
        </Badge>
      </TableCell>
      <TableCell className={`${cellPad} max-w-[200px] whitespace-nowrap align-top text-xs text-muted-foreground`}>
        <div className="whitespace-normal break-all text-foreground">{accountScope(token, accountNames)}</div>
        <Badge
          variant={token.require_send_approval ? 'secondary' : 'warning'}
          className="mt-1 whitespace-nowrap"
        >
          {approvalLabel(token)}
        </Badge>
      </TableCell>
      <TableCell className={`${cellPad} whitespace-nowrap align-top text-xs tabular-nums text-muted-foreground`}>
        {formatTime(token.last_used_at, 'tokens.row.neverUsed')}
      </TableCell>
      <TableCell className={`${cellPad} whitespace-nowrap align-top text-xs tabular-nums text-muted-foreground`}>
        {formatTime(token.expires_at, 'tokens.row.neverExpires')}
      </TableCell>
      <TableCell className={`${cellPad} text-right align-top`}>
        {/* 吊销是行内唯一的破坏性动作：钧红描边白瓷按钮，不抢页头深钴蓝主按钮的焦点。 */}
        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={revoked || revoking}
          className="text-destructive"
          onClick={() => onRevoke(token)}
        >
          {revoking
            ? t('tokens.row.revoking')
            : revoked
              ? t('tokens.row.inactive')
              : t('tokens.row.revoke')}
        </Button>
      </TableCell>
    </TableRow>
  )
}

/** AI 令牌管理：列表展示权限、邮箱范围、确认策略，并提供创建与吊销入口。 */
export function AgentTokensPage({ client, embedded = false }: AgentTokensPageProps) {
  const queryClient = useQueryClient()
  const [notice, setNotice] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [creating, setCreating] = useState(false)
  // 一次性明文交给接入弹窗展示，关闭后本页不再保留。
  const [created, setCreated] = useState<CreateAgentTokenResult | null>(null)

  const tokens = useQuery({
    queryKey: TOKENS_KEY,
    queryFn: () => client.listAgentTokens(),
    staleTime: 15_000,
  })

  const accounts = useQuery({
    queryKey: ACCOUNTS_KEY,
    queryFn: () => client.listAccounts(),
    staleTime: 60_000,
  })

  const accountNames = new Map(
    (accounts.data?.accounts ?? []).map((account) => [account.id, account.display_name || account.email_address]),
  )

  const create = useMutation({
    mutationFn: (input: CreateAgentTokenInput) => client.createAgentToken(input),
    onSuccess: (result) => {
      setError(null)
      setCreated(result)
      setCreating(false)
      setNotice(t('tokens.page.created', { name: result.name }))
      void queryClient.invalidateQueries({ queryKey: TOKENS_KEY })
    },
    onError: (cause) => setError(describeError(cause)),
  })

  const revoke = useMutation({
    mutationFn: (id: string) => client.revokeAgentToken(id),
    onSuccess: (token) => {
      setError(null)
      setNotice(t('tokens.page.revoked', { name: token.name }))
      void queryClient.invalidateQueries({ queryKey: TOKENS_KEY })
    },
    onError: (cause) => setError(describeError(cause)),
  })

  function confirmRevoke(token: AgentToken) {
    setNotice(null)
    setError(null)
    const ok = window.confirm(t('tokens.page.revokeConfirm', { name: token.name }))
    if (ok) revoke.mutate(token.id)
  }

  const list = tokens.data?.tokens ?? []

  return (
    <section className="space-y-6">
      <header className={embedded ? 'flex justify-end' : 'flex flex-wrap items-start justify-between gap-3'}>
        {embedded ? null : (
          <div className="space-y-1.5">
            <h1 className="font-serif text-display-sm font-normal text-foreground">
              {t('tokens.page.title')}
            </h1>
            <p className="text-sm text-muted-foreground">{t('tokens.page.subtitle')}</p>
          </div>
        )}
        {/* 页头唯一主按钮：深钴蓝釉。 */}
        <Button
          type="button"
          onClick={() => {
            setNotice(null)
            setError(null)
            setCreating(true)
          }}
        >
          <Plus strokeWidth={1.75} />
          {t('tokens.page.create')}
        </Button>
      </header>

      {notice ? (
        <Alert role="status">
          <AlertDescription>{notice}</AlertDescription>
        </Alert>
      ) : null}
      {error ? (
        <Alert variant="destructive" role="alert">
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      ) : null}

      {tokens.isLoading ? (
        <div role="status" aria-label={t('tokens.page.loading')} className="space-y-3">
          <p className="sr-only">{t('tokens.page.loading')}</p>
          <Skeleton className="h-12 w-full" />
          <Skeleton className="h-12 w-full" />
        </div>
      ) : null}

      {tokens.isError ? (
        <Alert variant="destructive" role="alert">
          <AlertDescription className="flex flex-wrap items-center justify-between gap-3">
            <span>{describeError(tokens.error)}</span>
            <Button type="button" variant="outline" size="sm" onClick={() => void tokens.refetch()}>
              {t('tokens.page.retry')}
            </Button>
          </AlertDescription>
        </Alert>
      ) : null}

      {!tokens.isLoading && !tokens.isError && list.length === 0 ? (
        <div className="flex flex-col items-center rounded-card bg-card px-6 py-12 text-center shadow-porcelain">
          <span className="grid h-11 w-11 place-items-center rounded-full bg-muted text-muted-foreground shadow-porcelain-btn">
            <KeyRound aria-hidden="true" className="h-5 w-5" strokeWidth={1.75} />
          </span>
          <p className="mt-3 text-sm font-medium text-foreground">{t('tokens.page.emptyTitle')}</p>
          <p className="mt-1 text-sm text-muted-foreground">{t('tokens.page.emptyHint')}</p>
        </div>
      ) : null}

      {list.length > 0 ? (
        <div className="overflow-x-auto rounded-card bg-card shadow-porcelain">
          <Table className="min-w-[640px]">
            <TableHeader>
              <TableRow>
                <TableHead className="px-3">{t('tokens.create.name')}</TableHead>
                <TableHead className="px-3">{t('tokens.create.permission')}</TableHead>
                <TableHead className="px-3">{t('tokens.row.scope')}</TableHead>
                <TableHead className="px-3">{t('tokens.columns.lastUsed')}</TableHead>
                <TableHead className="px-3">{t('tokens.columns.expires')}</TableHead>
                <TableHead className="px-3 text-right">{t('tokens.columns.actions')}</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {list.map((token) => (
                <TokenRow
                  key={token.id}
                  token={token}
                  accountNames={accountNames}
                  revoking={revoke.isPending && revoke.variables === token.id}
                  onRevoke={confirmRevoke}
                />
              ))}
            </TableBody>
          </Table>
        </div>
      ) : null}

      <CreateTokenModal
        open={creating}
        accounts={accounts.data?.accounts ?? []}
        submitting={create.isPending}
        submitError={create.isError ? describeError(create.error) : null}
        onClose={() => setCreating(false)}
        onSubmit={(values) => create.mutate(values)}
      />

      <McpConfigSnippetModal created={created} onClose={() => setCreated(null)} />
    </section>
  )
}
