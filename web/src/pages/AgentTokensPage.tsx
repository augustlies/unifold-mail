import {
  UnifoldApiError, type AgentPermissionLevel, type AgentToken,
  type CreateAgentTokenInput, type CreateAgentTokenResult, type UnifoldClient,
} from '@unifold/shared'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'
import { t } from '../appI18n'
import { CreateTokenModal } from '../components/CreateTokenModal'
import { McpConfigSnippetModal } from '../components/McpConfigSnippetModal'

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
const PERMISSION_STYLES: Record<AgentPermissionLevel, string> = {
  read: 'bg-slate-100 text-slate-700 ring-slate-200',
  organize: 'bg-sky-50 text-sky-700 ring-sky-200',
  send: 'bg-amber-50 text-amber-700 ring-amber-200',
}

const primary =
  'inline-flex items-center justify-center rounded-lg bg-indigo-600 px-4 py-2.5 text-sm font-medium text-white shadow-sm transition hover:bg-indigo-500 disabled:cursor-not-allowed disabled:opacity-60'
const secondary =
  'inline-flex items-center justify-center rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm font-medium text-slate-700 shadow-sm transition hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-60'
const danger =
  'inline-flex items-center justify-center rounded-lg border border-red-200 bg-white px-3 py-1.5 text-sm font-medium text-red-600 shadow-sm transition hover:bg-red-50 disabled:cursor-not-allowed disabled:opacity-60'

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
    <li
      data-testid="agent-token-row"
      className={`rounded-xl border p-4 shadow-sm ${
        revoked ? 'border-slate-200 bg-slate-50' : 'border-slate-200 bg-white'
      }`}
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <p className="truncate text-sm font-semibold text-slate-900">{token.name}</p>
            <span
              className={`rounded-full px-2 py-0.5 text-xs font-medium ring-1 ring-inset ${
                PERMISSION_STYLES[token.permission_level]
              }`}
              title={t(PERMISSION_HINT_KEYS[token.permission_level])}
            >
              {t(PERMISSION_LABEL_KEYS[token.permission_level])}
            </span>
            {revoked ? (
              <span className="rounded-full bg-red-50 px-2 py-0.5 text-xs font-medium text-red-700 ring-1 ring-inset ring-red-200">
                {t('tokens.row.revokedBadge')}
              </span>
            ) : null}
          </div>
          <p className="mt-1 font-mono text-sm text-slate-500" title={t('tokens.row.prefixTitle')}>
            {maskPrefix(token.token_prefix)}
          </p>
        </div>
        <button
          type="button"
          className={danger}
          disabled={revoked || revoking}
          onClick={() => onRevoke(token)}
        >
          {revoking
            ? t('tokens.row.revoking')
            : revoked
              ? t('tokens.row.inactive')
              : t('tokens.row.revoke')}
        </button>
      </div>
      <dl className="mt-3 grid gap-x-6 gap-y-1 text-xs text-slate-500 sm:grid-cols-2">
        <div className="flex gap-1">
          <dt className="shrink-0 text-slate-400">{t('tokens.row.scope')}</dt>
          <dd className="min-w-0 break-all text-slate-600">{accountScope(token)}</dd>
        </div>
        <div className="flex gap-1">
          <dt className="shrink-0 text-slate-400">{t('tokens.row.approval')}</dt>
          <dd className="text-slate-600">{approvalLabel(token)}</dd>
        </div>
        <div className="flex gap-1">
          <dt className="shrink-0 text-slate-400">{t('tokens.row.lastUsed')}</dt>
          <dd className="text-slate-600">{formatTime(token.last_used_at, 'tokens.row.neverUsed')}</dd>
        </div>
        <div className="flex gap-1">
          <dt className="shrink-0 text-slate-400">{t('tokens.row.expires')}</dt>
          <dd className="text-slate-600">{formatTime(token.expires_at, 'tokens.row.neverExpires')}</dd>
        </div>
      </dl>
    </li>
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
    <section className="space-y-6">
      <header className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-slate-900">{t('tokens.page.title')}</h1>
          <p className="mt-2 text-sm text-slate-500">{t('tokens.page.subtitle')}</p>
        </div>
        <button
          type="button"
          className={primary}
          onClick={() => {
            setNotice(null)
            setError(null)
            setCreating(true)
          }}
        >
          {t('tokens.page.create')}
        </button>
      </header>

      {notice ? (
        <p role="status" className="rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-sm text-emerald-700">
          {notice}
        </p>
      ) : null}
      {error ? (
        <p role="alert" className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">
          {error}
        </p>
      ) : null}

      {tokens.isLoading ? <p className="text-sm text-slate-500">{t('tokens.page.loading')}</p> : null}

      {tokens.isError ? (
        <div role="alert" className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">
          <p>{describeError(tokens.error)}</p>
          <button type="button" className={`${secondary} mt-2`} onClick={() => void tokens.refetch()}>
            {t('tokens.page.retry')}
          </button>
        </div>
      ) : null}

      {!tokens.isLoading && !tokens.isError && list.length === 0 ? (
        <div className="rounded-xl border border-dashed border-slate-300 bg-white px-6 py-12 text-center">
          <p className="text-sm font-medium text-slate-700">{t('tokens.page.emptyTitle')}</p>
          <p className="mt-1 text-sm text-slate-500">{t('tokens.page.emptyHint')}</p>
        </div>
      ) : null}

      <ul className="space-y-3">
        {list.map((token) => (
          <TokenRow
            key={token.id}
            token={token}
            revoking={revoke.isPending && revoke.variables === token.id}
            onRevoke={confirmRevoke}
          />
        ))}
      </ul>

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
