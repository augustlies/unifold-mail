import { UnifoldApiError, type AuditLogEntry, type UnifoldClient } from '@unifold/shared'
import { useInfiniteQuery } from '@tanstack/react-query'
import { useState } from 'react'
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

export const AUDIT_ACTOR_FILTERS: ReadonlyArray<{ value: AuditActorFilter; label: string }> = [
  { value: 'all', label: '全部' },
  { value: 'user', label: '人类' },
  { value: 'agent_token', label: 'AI 令牌' },
]

const ACTOR_LABELS: Record<string, string> = {
  user: '人类',
  agent_token: 'AI 令牌',
  system: '系统',
}

/** 后端写入的审计动作名 → 中文说明；未收录的动作原样显示。 */
const ACTION_LABELS: Record<string, string> = {
  'auth.login': '登录',
  'auth.login.totp': '登录（两步验证）',
  'auth.login.failed': '登录失败',
  'auth.logout': '退出登录',
  'auth.totp.enabled': '启用两步验证',
  'auth.totp.disabled': '关闭两步验证',
  'auth.totp.failed': '两步验证失败',
  'agent_token.created': '创建 AI 令牌',
  'agent_token.updated': '修改 AI 令牌',
  'agent_token.revoked': '吊销 AI 令牌',
  'approval.approve': '批准发信',
  'approval.reject': '驳回发信',
  'approval.approve_failed': '批准后发信失败',
  'account.created': '添加邮箱',
  'account.updated': '修改邮箱',
  'account.deleted': '删除邮箱',
  'account.sync_requested': '手动同步',
  list_accounts: '列出邮箱',
  search_emails: '搜索邮件',
  read_email_thread: '读取邮件',
  organize_emails: '整理邮件',
  send_email: '发信',
  create_draft: '创建草稿',
  list_pending_approvals: '查看待确认发信',
  'tools/list': '列出工具',
  'tools/call': '调用工具',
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
  if (error instanceof UnifoldApiError) {
    if (error.status === 401) return '登录状态已过期，请重新登录。'
    // 后端安全拦截：只有 Agent 令牌会命中，正常人类会话不应出现。
    if (error.status === 403) return '当前身份无权查看审计日志，请用管理员账号登录。'
    if (error.status === 429) return '操作过于频繁，请稍后再试。'
    return error.message
  }
  return '网络异常，请稍后重试。'
}

function formatTime(ms: number): string {
  return new Date(ms).toLocaleString('zh-CN', { hour12: false })
}

function actionLabel(action: string): string {
  return ACTION_LABELS[action] ?? action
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
        {open ? '收起参数摘要' : '展开参数摘要'}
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
            {ACTOR_LABELS[entry.actor_type] ?? entry.actor_type}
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
          <dt className="shrink-0 text-slate-400">执行者：</dt>
          <dd className="min-w-0 break-all text-slate-600">
            {token ? (
              <>
                {token.name || '（未命名令牌）'}
                {token.prefix ? <span className="ml-1 font-mono">{`${token.prefix}…`}</span> : null}
              </>
            ) : (
              <span className="font-mono">{entry.actor_id || '—'}</span>
            )}
          </dd>
        </div>
        <div className="flex gap-1">
          <dt className="shrink-0 text-slate-400">目标：</dt>
          <dd className="min-w-0 break-all text-slate-600">
            {entry.target_type || '—'}
            {entry.target_id ? <span className="ml-1 font-mono">{entry.target_id}</span> : null}
          </dd>
        </div>
        <div className="flex gap-1">
          <dt className="shrink-0 text-slate-400">IP 地址：</dt>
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
        <h1 className="text-2xl font-semibold tracking-tight text-slate-900">安全审计日志</h1>
        <p className="mt-2 text-sm text-slate-500">
          登录、主密钥备份确认与 AI 令牌的每一次调用都记录在这里；参数摘要已由服务端脱敏，不含令牌明文与邮件正文。
        </p>
      </header>

      <div className="flex flex-wrap items-center gap-3">
        <div role="tablist" aria-label="按执行者类型筛选审计日志" className="flex flex-wrap gap-2">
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
                {option.label}
              </button>
            )
          })}
        </div>
        <input
          type="search"
          aria-label="按动作关键词筛选"
          placeholder="按动作关键词筛选，如 send_email"
          value={keyword}
          onChange={(event) => setKeyword(event.target.value)}
          className="min-w-56 flex-1 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm text-slate-700 shadow-sm focus:border-indigo-400 focus:outline-none"
        />
      </div>

      {logs.isLoading ? <p className="text-sm text-slate-500">正在加载审计日志…</p> : null}

      {logs.isError ? (
        <div role="alert" className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">
          <p>{describeError(logs.error)}</p>
          <button type="button" className={`${secondary} mt-2`} onClick={() => void logs.refetch()}>
            重试
          </button>
        </div>
      ) : null}

      {!logs.isLoading && !logs.isError && all.length === 0 ? (
        <div className="rounded-xl border border-dashed border-slate-300 bg-white px-6 py-12 text-center">
          <p className="text-sm font-medium text-slate-700">暂无审计记录</p>
          <p className="mt-1 text-sm text-slate-500">登录、修改安全设置或 AI 调用后会在这里留下记录。</p>
        </div>
      ) : null}

      {!logs.isLoading && !logs.isError && all.length > 0 && visible.length === 0 ? (
        <p className="text-sm text-slate-500">没有符合当前筛选条件的记录。</p>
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
