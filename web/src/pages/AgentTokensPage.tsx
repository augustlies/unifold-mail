import {
  UnifoldApiError, type AgentPermissionLevel, type AgentToken,
  type CreateAgentTokenInput, type CreateAgentTokenResult, type UnifoldClient,
} from '@unifold/shared'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'
import { CreateTokenModal } from '../components/CreateTokenModal'

export interface AgentTokensPageProps {
  client: UnifoldClient
}

const TOKENS_KEY = ['agent-tokens'] as const
const ACCOUNTS_KEY = ['accounts'] as const

const PERMISSION_LABELS: Record<AgentPermissionLevel, string> = {
  read: '只读',
  organize: '允许整理',
  send: '允许发信',
}
const PERMISSION_HINTS: Record<AgentPermissionLevel, string> = {
  read: '只能读取邮件与搜索',
  organize: '可读取，并可归档、移动、标记',
  send: '可读取、整理，并可代你发信',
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
    if (error.status === 401) return '登录状态已过期，请重新登录。'
    if (error.status === 403) return '当前身份无权管理 AI 令牌，请用管理员账号登录。'
    if (error.status === 429) return '操作过于频繁，请稍后再试。'
    return error.message
  }
  return '网络异常，请稍后重试。'
}

/** 令牌明文只回传前 12 个字符，界面再补省略号，避免被误当成完整钥匙。 */
function maskPrefix(prefix: string): string {
  return `${prefix}…`
}

function formatTime(ms: number, never: string): string {
  if (!ms) return never
  return new Date(ms).toLocaleString('zh-CN', { hour12: false })
}

function accountScope(token: AgentToken): string {
  if (token.allowed_account_ids.includes('*')) return '全部邮箱'
  return token.allowed_account_ids.join('、')
}

function approvalLabel(token: AgentToken): string {
  if (token.require_send_approval) return '发信需人工确认'
  return `免确认直发 · 每日上限 ${token.daily_send_limit} 封`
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
              title={PERMISSION_HINTS[token.permission_level]}
            >
              {PERMISSION_LABELS[token.permission_level]}
            </span>
            {revoked ? (
              <span className="rounded-full bg-red-50 px-2 py-0.5 text-xs font-medium text-red-700 ring-1 ring-inset ring-red-200">
                已吊销
              </span>
            ) : null}
          </div>
          <p className="mt-1 font-mono text-sm text-slate-500" title="令牌前缀（完整钥匙只在创建时显示一次）">
            {maskPrefix(token.token_prefix)}
          </p>
        </div>
        <button
          type="button"
          className={danger}
          disabled={revoked || revoking}
          onClick={() => onRevoke(token)}
        >
          {revoking ? '正在吊销…' : revoked ? '已失效' : '吊销'}
        </button>
      </div>
      <dl className="mt-3 grid gap-x-6 gap-y-1 text-xs text-slate-500 sm:grid-cols-2">
        <div className="flex gap-1">
          <dt className="shrink-0 text-slate-400">邮箱范围：</dt>
          <dd className="min-w-0 break-all text-slate-600">{accountScope(token)}</dd>
        </div>
        <div className="flex gap-1">
          <dt className="shrink-0 text-slate-400">发信确认：</dt>
          <dd className="text-slate-600">{approvalLabel(token)}</dd>
        </div>
        <div className="flex gap-1">
          <dt className="shrink-0 text-slate-400">最近使用：</dt>
          <dd className="text-slate-600">{formatTime(token.last_used_at, '从未使用')}</dd>
        </div>
        <div className="flex gap-1">
          <dt className="shrink-0 text-slate-400">过期时间：</dt>
          <dd className="text-slate-600">{formatTime(token.expires_at, '永不过期')}</dd>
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
  // 一次性明文先由本页临时接收，M4-T07d 换成 MCP 配置片段弹窗。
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
      setNotice(`已创建「${result.name}」，请立即复制保存钥匙，关闭后无法再次查看。`)
      void queryClient.invalidateQueries({ queryKey: TOKENS_KEY })
    },
    onError: (cause) => setError(describeError(cause)),
  })

  const revoke = useMutation({
    mutationFn: (id: string) => client.revokeAgentToken(id),
    onSuccess: (token) => {
      setError(null)
      setNotice(`已吊销「${token.name}」，该令牌立即失效。`)
      void queryClient.invalidateQueries({ queryKey: TOKENS_KEY })
    },
    onError: (cause) => setError(describeError(cause)),
  })

  function confirmRevoke(token: AgentToken) {
    setNotice(null)
    setError(null)
    const ok = window.confirm(
      `确定吊销「${token.name}」吗？吊销后使用该令牌的 AI 助手会立即失去访问权限，且无法恢复。`,
    )
    if (ok) revoke.mutate(token.id)
  }

  const list = tokens.data?.tokens ?? []

  return (
    <section className="space-y-6">
      <header className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-slate-900">AI 令牌管理</h1>
          <p className="mt-2 text-sm text-slate-500">
            给 AI 助手签发独立钥匙（gy_pat_），按档位限制它能读、能整理还是能发信；随时可一键吊销。
          </p>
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
          创建 AI 令牌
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

      {tokens.isLoading ? <p className="text-sm text-slate-500">正在加载令牌…</p> : null}

      {tokens.isError ? (
        <div role="alert" className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">
          <p>{describeError(tokens.error)}</p>
          <button type="button" className={`${secondary} mt-2`} onClick={() => void tokens.refetch()}>
            重试
          </button>
        </div>
      ) : null}

      {!tokens.isLoading && !tokens.isError && list.length === 0 ? (
        <div className="rounded-xl border border-dashed border-slate-300 bg-white px-6 py-12 text-center">
          <p className="text-sm font-medium text-slate-700">还没有 AI 令牌</p>
          <p className="mt-1 text-sm text-slate-500">创建一把只读令牌，即可让 AI 助手安全地读取你的邮件。</p>
        </div>
      ) : null}

      {created ? (
        <div className="rounded-xl border border-amber-200 bg-amber-50 px-4 py-3">
          <p className="text-sm font-medium text-amber-900">
            新钥匙「{created.name}」的完整明文（只显示这一次）：
          </p>
          <p className="mt-1 break-all font-mono text-sm text-amber-900">{created.token}</p>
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
    </section>
  )
}
