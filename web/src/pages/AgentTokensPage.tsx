import {
  UnifoldApiError, type AgentPermissionLevel, type AgentToken,
  type CreateAgentTokenInput, type CreateAgentTokenResult, type UnifoldClient,
} from '@unifold/shared'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { KeyRound, Plus } from 'lucide-react'
import { useState } from 'react'
import { t } from '../appI18n'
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
}

const TOKENS_KEY = ['agent-tokens'] as const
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
const PERMISSION_VARIANTS: Record<AgentPermissionLevel, 'secondary' | 'outline' | 'default'> = {
  read: 'secondary',
  organize: 'outline',
  send: 'default',
}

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

function accountScope(token: AgentToken): string {
  if (token.allowed_account_ids.includes('*')) return t('tokens.row.allAccounts')
  return token.allowed_account_ids.join('、')
}

function approvalLabel(token: AgentToken): string {
  if (token.require_send_approval) return t('tokens.row.requireApproval')
  return t('tokens.row.autoSend', { count: token.daily_send_limit })
}

interface RowProps {
  token: AgentToken
  revoking: boolean
  onRevoke: (token: AgentToken) => void
}

function TokenRow({ token, revoking, onRevoke }: RowProps) {
  const revoked = token.revoked_at > 0
  return (
    <TableRow data-testid="agent-token-row" className={revoked ? 'bg-muted/40 opacity-75' : undefined}>
      <TableCell className="align-top">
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
      <TableCell className="whitespace-nowrap align-top">
        <Badge
          className="whitespace-nowrap"
          variant={PERMISSION_VARIANTS[token.permission_level]}
          title={t(PERMISSION_HINT_KEYS[token.permission_level])}
        >
          {t(PERMISSION_LABEL_KEYS[token.permission_level])}
        </Badge>
      </TableCell>
      <TableCell className="max-w-[200px] whitespace-nowrap align-top text-xs text-muted-foreground">
        <div className="whitespace-normal break-all text-foreground">{accountScope(token)}</div>
        <Badge
          variant={token.require_send_approval ? 'secondary' : 'outline'}
          className="mt-1 whitespace-nowrap"
        >
          {approvalLabel(token)}
        </Badge>
      </TableCell>
      <TableCell className="whitespace-nowrap align-top text-xs tabular-nums text-muted-foreground">
        {formatTime(token.last_used_at, 'tokens.row.neverUsed')}
      </TableCell>
      <TableCell className="whitespace-nowrap align-top text-xs tabular-nums text-muted-foreground">
        {formatTime(token.expires_at, 'tokens.row.neverExpires')}
      </TableCell>
      <TableCell className="text-right align-top">
        <Button
          type="button"
          variant="destructive"
          size="sm"
          disabled={revoked || revoking}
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
export function AgentTokensPage({ client }: AgentTokensPageProps) {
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
    enabled: creating,
  })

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
    <section className="v7-page space-y-6">
      <header className="v7-page-header flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="v7-page-title font-serif text-xl font-bold tracking-tight text-foreground">
            {t('tokens.page.title')}
          </h1>
          <p className="mt-1 text-sm text-muted-foreground">{t('tokens.page.subtitle')}</p>
        </div>
        <Button
          type="button"
          className="v7-btn-primary"
          onClick={() => {
            setNotice(null)
            setError(null)
            setCreating(true)
          }}
        >
          <Plus className="h-4 w-4" />
          {t('tokens.page.create')}
        </Button>
      </header>

      {notice ? (
        <Alert role="status">
          <AlertDescription>{notice}</AlertDescription>
        </Alert>
      ) : null}
      {error ? (
        <Alert variant="destructive" role="alert" className="v7-alert-error">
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
        <div className="v7-empty flex flex-col items-center rounded-xl border border-dashed border-border bg-card px-6 py-12 text-center">
          <KeyRound className="h-8 w-8 text-muted-foreground/60" />
          <p className="mt-3 text-sm font-medium text-foreground">{t('tokens.page.emptyTitle')}</p>
          <p className="mt-1 text-sm text-muted-foreground">{t('tokens.page.emptyHint')}</p>
        </div>
      ) : null}

      {list.length > 0 ? (
        <div className="v7-table-wrap overflow-x-auto rounded-lg border border-border bg-card">
          <Table className="v7-table min-w-[640px]">
            <TableHeader>
              <TableRow>
                <TableHead>{t('tokens.create.name')}</TableHead>
                <TableHead>{t('tokens.create.permission')}</TableHead>
                <TableHead>{t('tokens.row.scope')}</TableHead>
                <TableHead>{t('tokens.columns.lastUsed')}</TableHead>
                <TableHead>{t('tokens.columns.expires')}</TableHead>
                <TableHead className="text-right">{t('tokens.columns.actions')}</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {list.map((token) => (
                <TokenRow
                  key={token.id}
                  token={token}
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
