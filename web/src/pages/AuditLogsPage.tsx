import { UnifoldApiError, agentErrorKind, type AuditLogEntry, type UnifoldClient } from '@unifold/shared'
import { useInfiniteQuery } from '@tanstack/react-query'
import { useState } from 'react'
import { t } from '../appI18n'
import { LoadMoreButton } from './ApprovalStatusFilter'

export interface AuditLogsPageProps {
  client: UnifoldClient
}

/** 每页条数（后端默认 50、上限 200）。 */
export const AUDIT_PAGE_SIZE = 20

/** 展开后的 detail_json 最多显示的字符数，超出部分截断并提示。 */
export const AUDIT_DETAIL_MAX_CHARS = 1200

/** 执行者类型筛选：`all` 不带参数，其余按 actor_type 过滤。 */
export type AuditActorFilter = 'all' | 'user' | 'agent_token'

export const AUDIT_ACTOR_FILTERS: ReadonlyArray<{ value: AuditActorFilter; labelKey: string }> = [
  { value: 'all', labelKey: 'audit.actor.all' },
  { value: 'user', labelKey: 'audit.actor.user' },
  { value: 'agent_token', labelKey: 'audit.actor.agent_token' },
]

/** 执行者类型 → 词典 key；未收录的类型原样显示后端值。 */
const ACTOR_LABEL_KEYS: Record<string, string> = {
  user: 'audit.actor.user',
  agent_token: 'audit.actor.agent_token',
  system: 'audit.actor.system',
}

/** 后端写入的审计动作名 → 词典 key；未收录的动作原样显示。 */
const ACTION_LABEL_KEYS: Record<string, string> = {
  'auth.login': 'audit.action.authLogin',
  'auth.login.totp': 'audit.action.authLoginTotp',
  'auth.login.failed': 'audit.action.authLoginFailed',
  'auth.logout': 'audit.action.authLogout',
  'auth.totp.enabled': 'audit.action.authTotpEnabled',
  'auth.totp.disabled': 'audit.action.authTotpDisabled',
  'auth.totp.failed': 'audit.action.authTotpFailed',
  'agent_token.created': 'audit.action.agentTokenCreated',
  'agent_token.updated': 'audit.action.agentTokenUpdated',
  'agent_token.revoked': 'audit.action.agentTokenRevoked',
  'approval.approve': 'audit.action.approvalApprove',
  'approval.reject': 'audit.action.approvalReject',
  'approval.approve_failed': 'audit.action.approvalApproveFailed',
  'account.created': 'audit.action.accountCreated',
  'account.updated': 'audit.action.accountUpdated',
  'account.deleted': 'audit.action.accountDeleted',
  'account.sync_requested': 'audit.action.accountSyncRequested',
  list_accounts: 'audit.action.listAccounts',
  search_emails: 'audit.action.searchEmails',
  read_email_thread: 'audit.action.readEmailThread',
  organize_emails: 'audit.action.organizeEmails',
  send_email: 'audit.action.sendEmail',
  create_draft: 'audit.action.createDraft',
  list_pending_approvals: 'audit.action.listPendingApprovals',
  'tools/list': 'audit.action.toolsList',
  'tools/call': 'audit.action.toolsCall',
}

const badgeTone: Record<string, string> = {
  user: 'bg-slate-100 text-slate-700 ring-slate-200',
  agent_token: 'bg-indigo-50 text-indigo-700 ring-indigo-200',
  system: 'bg-sky-50 text-sky-700 ring-sky-200',
}

const tabBase = 'rounded-full px-3 py-1 text-sm font-medium transition'
const tabActive = `${tabBase} bg-indigo-600 text-white shadow-sm`
const tabIdle = `${tabBase} border border-slate-300 bg-white text-slate-600 hover:bg-slate-50`
const secondary =
  'inline-flex items-center justify-center rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm font-medium text-slate-700 shadow-sm transition hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-60'

function describeError(error: unknown): string {
  // 后端安全拦截：只有 Agent 令牌会命中，正常人类会话不应出现。
  if (agentErrorKind(error) === 'forbiddenAuditLog') return t('errors.agentForbiddenAuditLog')
  if (error instanceof UnifoldApiError) {
    if (error.status === 401) return t('errors.invalidCredentials')
    if (error.status === 403) return t('errors.agentForbiddenAuditLog')
    if (error.status === 429) return t('errors.rateLimited')
    return error.message
  }
  return t('errors.network')
}

function formatTime(ms: number): string {
  return new Date(ms).toLocaleString('zh-CN', { hour12: false })
}

function actorLabel(actorType: string): string {
  const key = ACTOR_LABEL_KEYS[actorType]
  return key ? t(key) : actorType
}

function actionLabel(action: string): string {
  const key = ACTION_LABEL_KEYS[action]
  return key ? t(key) : action
}

/** 从已脱敏的 detail_json 里取令牌名与前缀掩码；取不到就返回 null。 */
function tokenIdentity(entry: AuditLogEntry): { name: string; prefix: string } | null {
  if (entry.actor_type !== 'agent_token') return null
  let detail: unknown
  try {
    detail = JSON.parse(entry.detail_json)
  } catch {
    return null
  }
  if (typeof detail !== 'object' || detail === null) return null
  const record = detail as Record<string, unknown>
  const name = typeof record.name === 'string' ? record.name : ''
  const prefix = typeof record.token_prefix === 'string' ? record.token_prefix : ''
  if (!name && !prefix) return null
  return { name, prefix }
}

/** 把脱敏后的 detail_json 格式化成缩进 JSON；非法 JSON 原样返回。 */
function formatDetail(raw: string): string {
  if (!raw) return '{}'
  try {
    return JSON.stringify(JSON.parse(raw), null, 2)
  } catch {
    return raw
  }
}

function DetailBlock({ raw }: { raw: string }) {
  const [open, setOpen] = useState(false)
  const formatted = formatDetail(raw)
  const truncated = formatted.length > AUDIT_DETAIL_MAX_CHARS
  const shown = truncated ? `${formatted.slice(0, AUDIT_DETAIL_MAX_CHARS)}…` : formatted
  return (
    <div className="mt-2">
      <button
        type="button"
        aria-expanded={open}
        className="text-xs font-medium text-indigo-600 hover:text-indigo-500"
        onClick={() => setOpen((value) => !value)}
      >
        {open ? t('audit.row.collapseDetail') : t('audit.row.expandDetail')}
      </button>
      {open ? (
        <pre
          data-testid="audit-detail"
          className="mt-1 max-h-64 overflow-auto whitespace-pre-wrap break-all rounded-lg bg-slate-50 px-3 py-2 text-xs text-slate-600"
        >
          {shown}
        </pre>
      ) : null}
    </div>
  )
}

function AuditRow({ entry }: { entry: AuditLogEntry }) {
  const token = tokenIdentity(entry)
  return (
    <li data-testid="audit-row" className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-2">
          <span
            data-testid="audit-actor"
            className={`shrink-0 rounded-full px-2 py-0.5 text-xs font-medium ring-1 ${badgeTone[entry.actor_type] ?? badgeTone.system}`}
          >
            {actorLabel(entry.actor_type)}
          </span>
          <p className="min-w-0 truncate text-sm font-semibold text-slate-900">
            {actionLabel(entry.action)}
            <span className="ml-2 font-mono text-xs font-normal text-slate-400">{entry.action}</span>
          </p>
        </div>
        <time className="text-xs text-slate-500">{formatTime(entry.created_at)}</time>
      </div>
      <dl className="mt-3 grid gap-x-6 gap-y-1 text-xs text-slate-500 sm:grid-cols-2">
        <div className="flex gap-1">
          <dt className="shrink-0 text-slate-400">{t('audit.row.actor')}</dt>
          <dd className="min-w-0 break-all text-slate-600">
            {token ? (
              <>
                {token.name || t('audit.row.unnamedToken')}
                {token.prefix ? <span className="ml-1 font-mono">{`${token.prefix}…`}</span> : null}
              </>
            ) : (
              <span className="font-mono">{entry.actor_id || '—'}</span>
            )}
          </dd>
        </div>
        <div className="flex gap-1">
          <dt className="shrink-0 text-slate-400">{t('audit.row.target')}</dt>
          <dd className="min-w-0 break-all text-slate-600">
            {entry.target_type || '—'}
            {entry.target_id ? <span className="ml-1 font-mono">{entry.target_id}</span> : null}
          </dd>
        </div>
        <div className="flex gap-1">
          <dt className="shrink-0 text-slate-400">{t('audit.row.ip')}</dt>
          <dd className="min-w-0 break-all font-mono text-slate-600">{entry.ip_address || '—'}</dd>
        </div>
      </dl>
      {/* detail_json 已由后端脱敏，前端只做格式化展示，绝不还原任何内容。 */}
      <DetailBlock raw={entry.detail_json} />
    </li>
  )
}

/**
 * 安全审计日志：登录事件、主密钥备份确认与 AI 令牌的每次工具/API 调用，
 * 按时间倒序分页展示。执行者类型与动作关键词在前端过滤（后端只支持
 * limit/offset），因此「加载更多」始终按未过滤的页大小推进。
 */
export function AuditLogsPage({ client }: AuditLogsPageProps) {
  const [actor, setActor] = useState<AuditActorFilter>('all')
  const [keyword, setKeyword] = useState('')

  const logs = useInfiniteQuery({
    queryKey: ['audit-logs', 'list'],
    queryFn: ({ pageParam }) =>
      client.listAuditLogs({
        limit: AUDIT_PAGE_SIZE,
        offset: pageParam > 0 ? pageParam : undefined,
      }),
    initialPageParam: 0,
    getNextPageParam: (last, pages) =>
      last.audit_logs.length < AUDIT_PAGE_SIZE
        ? undefined
        : pages.reduce((sum, page) => sum + page.audit_logs.length, 0),
    staleTime: 10_000,
  })

  const all = logs.data?.pages.flatMap((page) => page.audit_logs) ?? []
  const needle = keyword.trim().toLowerCase()
  const visible = all.filter((entry) => {
    if (actor !== 'all' && entry.actor_type !== actor) return false
    if (!needle) return true
    return `${entry.action} ${actionLabel(entry.action)}`.toLowerCase().includes(needle)
  })

  return (
    <section className="space-y-6">
      <header>
        <h1 className="text-2xl font-semibold tracking-tight text-slate-900">{t('audit.page.title')}</h1>
        <p className="mt-2 text-sm text-slate-500">{t('audit.page.subtitle')}</p>
      </header>

      <div className="flex flex-wrap items-center gap-3">
        <div role="tablist" aria-label={t('audit.page.actorFilterLabel')} className="flex flex-wrap gap-2">
          {AUDIT_ACTOR_FILTERS.map((option) => {
            const selected = option.value === actor
            return (
              <button
                key={option.value}
                type="button"
                role="tab"
                aria-selected={selected}
                className={selected ? tabActive : tabIdle}
                onClick={() => setActor(option.value)}
              >
                {t(option.labelKey)}
              </button>
            )
          })}
        </div>
        <input
          type="search"
          aria-label={t('audit.page.keywordLabel')}
          placeholder={t('audit.page.keywordPlaceholder')}
          value={keyword}
          onChange={(event) => setKeyword(event.target.value)}
          className="min-w-56 flex-1 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm text-slate-700 shadow-sm focus:border-indigo-400 focus:outline-none"
        />
      </div>

      {logs.isLoading ? <p className="text-sm text-slate-500">{t('audit.page.loading')}</p> : null}

      {logs.isError ? (
        <div role="alert" className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">
          <p>{describeError(logs.error)}</p>
          <button type="button" className={`${secondary} mt-2`} onClick={() => void logs.refetch()}>
            {t('audit.page.retry')}
          </button>
        </div>
      ) : null}

      {!logs.isLoading && !logs.isError && all.length === 0 ? (
        <div className="rounded-xl border border-dashed border-slate-300 bg-white px-6 py-12 text-center">
          <p className="text-sm font-medium text-slate-700">{t('audit.page.emptyTitle')}</p>
          <p className="mt-1 text-sm text-slate-500">{t('audit.page.emptyHint')}</p>
        </div>
      ) : null}

      {!logs.isLoading && !logs.isError && all.length > 0 && visible.length === 0 ? (
        <p className="text-sm text-slate-500">{t('audit.page.noMatch')}</p>
      ) : null}

      <ul className="space-y-3">
        {visible.map((entry) => (
          <AuditRow key={entry.id} entry={entry} />
        ))}
      </ul>

      {!logs.isError ? (
        <LoadMoreButton
          loaded={all.length}
          hasMore={logs.hasNextPage}
          loading={logs.isFetchingNextPage}
          onLoadMore={() => void logs.fetchNextPage()}
        />
      ) : null}
    </section>
  )
}
