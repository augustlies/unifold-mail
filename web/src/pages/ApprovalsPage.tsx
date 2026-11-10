import {
  UnifoldApiError, agentErrorKind, type ApprovalListItem, type UnifoldClient,
} from '@unifold/shared'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'

export interface ApprovalsPageProps {
  client: UnifoldClient
}

type Decision = 'approve' | 'reject'

const PENDING_KEY = ['approvals', 'pending'] as const

const primary =
  'inline-flex items-center justify-center rounded-lg bg-indigo-600 px-3 py-1.5 text-sm font-medium text-white shadow-sm transition hover:bg-indigo-500 disabled:cursor-not-allowed disabled:opacity-60'
const secondary =
  'inline-flex items-center justify-center rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm font-medium text-slate-700 shadow-sm transition hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-60'
const danger =
  'inline-flex items-center justify-center rounded-lg border border-red-200 bg-white px-3 py-1.5 text-sm font-medium text-red-600 shadow-sm transition hover:bg-red-50 disabled:cursor-not-allowed disabled:opacity-60'

/** 把失败映射为文案；`refresh` 表示服务端状态已变，需要重新拉列表。 */
function describeError(error: unknown): { message: string; refresh: boolean } {
  const kind = agentErrorKind(error)
  if (kind === 'alreadyDecided') return { message: '该审批单已被处理，列表已刷新。', refresh: true }
  // 后端安全拦截：只有 Agent 令牌会命中，正常人类会话不应出现。
  if (kind === 'forbiddenApproval') return { message: '当前身份无权审批发信，请重新登录后再试。', refresh: false }
  if (kind === 'sendFailed') return { message: '已批准，但邮件发送失败，请稍后在发信记录中查看原因。', refresh: true }
  if (error instanceof UnifoldApiError) {
    if (error.status === 401) return { message: '登录状态已过期，请重新登录。', refresh: false }
    if (error.status === 429) return { message: '操作过于频繁，请稍后再试。', refresh: false }
    return { message: error.message, refresh: false }
  }
  return { message: '网络异常，请稍后重试。', refresh: false }
}

function formatTime(ms: number): string {
  return new Date(ms).toLocaleString('zh-CN', { hour12: false })
}

function recipients(item: ApprovalListItem): string {
  return [...item.to, ...item.cc, ...item.bcc].join('、') || '（无收件人）'
}

interface CardProps {
  item: ApprovalListItem
  /** 本卡正在进行的操作（显示进度文案）。 */
  busy: Decision | null
  /** 任意审批单处理中时锁住全部按钮，防止重复提交。 */
  locked: boolean
  onDecide: (item: ApprovalListItem, decision: Decision) => void
}

function ApprovalCard({ item, busy, locked, onDecide }: CardProps) {
  const sender = item.from_account.display_name
    ? `${item.from_account.display_name} <${item.from_account.email_address}>`
    : item.from_account.email_address
  return (
    <li data-testid="approval-card" className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <p className="min-w-0 truncate text-sm font-semibold text-slate-900">{item.subject || '（无主题）'}</p>
        <div className="flex gap-2">
          <button type="button" className={primary} disabled={locked} onClick={() => onDecide(item, 'approve')}>
            {busy === 'approve' ? '正在批准…' : '批准'}
          </button>
          <button type="button" className={danger} disabled={locked} onClick={() => onDecide(item, 'reject')}>
            {busy === 'reject' ? '正在驳回…' : '驳回'}
          </button>
        </div>
      </div>
      <dl className="mt-3 grid gap-x-6 gap-y-1 text-xs text-slate-500 sm:grid-cols-2">
        <div className="flex gap-1">
          <dt className="shrink-0 text-slate-400">发件邮箱：</dt>
          <dd className="min-w-0 break-all text-slate-600">{sender}</dd>
        </div>
        <div className="flex gap-1">
          <dt className="shrink-0 text-slate-400">收件人：</dt>
          <dd className="min-w-0 break-all text-slate-600">{recipients(item)}</dd>
        </div>
        <div className="flex gap-1">
          <dt className="shrink-0 text-slate-400">发起令牌：</dt>
          <dd className="min-w-0 break-all text-slate-600">
            {item.token_name} <span className="font-mono">{`${item.token_prefix}…`}</span>
          </dd>
        </div>
        <div className="flex gap-1">
          <dt className="shrink-0 text-slate-400">提交时间：</dt>
          <dd className="text-slate-600">{formatTime(item.created_at)}</dd>
        </div>
      </dl>
      <p className="mt-3 line-clamp-3 whitespace-pre-line rounded-lg bg-slate-50 px-3 py-2 text-sm text-slate-600">
        {item.body_preview || '（无正文）'}
      </p>
    </li>
  )
}

/** 发信待确认队列：AI 提交的 pending 发信请求，由人类一键批准或驳回。 */
export function ApprovalsPage({ client }: ApprovalsPageProps) {
  const queryClient = useQueryClient()
  const [notice, setNotice] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)

  const pending = useQuery({
    queryKey: PENDING_KEY,
    queryFn: () => client.listApprovals({ status: 'pending' }),
    staleTime: 10_000,
  })

  const refresh = () => void queryClient.invalidateQueries({ queryKey: PENDING_KEY })

  const decide = useMutation({
    mutationFn: ({ id, decision }: { id: string; decision: Decision }) =>
      decision === 'approve' ? client.approveApproval(id) : client.rejectApproval(id),
    onSuccess: (_result, { decision }) => {
      setError(null)
      setNotice(decision === 'approve' ? '已批准，邮件正在发送。' : '已驳回。')
      refresh()
    },
    onError: (cause) => {
      const { message, refresh: stale } = describeError(cause)
      setNotice(null)
      setError(message)
      if (stale) refresh()
    },
  })

  function onDecide(item: ApprovalListItem, decision: Decision) {
    if (decide.isPending) return
    setNotice(null)
    setError(null)
    decide.mutate({ id: item.id, decision })
  }

  const list = pending.data?.approvals ?? []
  const busyId = decide.isPending ? decide.variables?.id : undefined

  return (
    <section className="space-y-6">
      <header>
        <h1 className="text-2xl font-semibold tracking-tight text-slate-900">发信待确认</h1>
        <p className="mt-2 text-sm text-slate-500">
          AI 助手请求代你发出的邮件会先停在这里，确认无误后再批准发送；不认可的直接驳回。
        </p>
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

      {pending.isLoading ? <p className="text-sm text-slate-500">正在加载待确认请求…</p> : null}

      {pending.isError ? (
        <div role="alert" className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">
          <p>{describeError(pending.error).message}</p>
          <button type="button" className={`${secondary} mt-2`} onClick={() => void pending.refetch()}>
            重试
          </button>
        </div>
      ) : null}

      {!pending.isLoading && !pending.isError && list.length === 0 ? (
        <div className="rounded-xl border border-dashed border-slate-300 bg-white px-6 py-12 text-center">
          <p className="text-sm font-medium text-slate-700">没有待确认的发信请求</p>
          <p className="mt-1 text-sm text-slate-500">AI 助手提交发信后，会在这里等你确认。</p>
        </div>
      ) : null}

      <ul className="space-y-3">
        {list.map((item) => (
          <ApprovalCard
            key={item.id}
            item={item}
            busy={busyId === item.id ? (decide.variables?.decision ?? null) : null}
            locked={decide.isPending}
            onDecide={onDecide}
          />
        ))}
      </ul>
    </section>
  )
}
