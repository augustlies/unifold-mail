import {
  UnifoldApiError, agentErrorKind, type ApprovalListItem, type UnifoldClient,
} from '@unifold/shared'
import { useInfiniteQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import { useCallback, useEffect, useState } from 'react'
import { t } from '../appI18n'
import { ApprovalFullBody } from '../components/ApprovalFullBody'
import {
  ApprovalStatusFilter, LoadMoreButton, approvalStatusLabel, type ApprovalFilter,
} from './ApprovalStatusFilter'

export interface ApprovalsPageProps {
  client: UnifoldClient
}

type Decision = 'approve' | 'reject'

/** 所有审批列表缓存的公共前缀；批准/驳回后按前缀失效，当前筛选立即重拉。 */
const APPROVALS_KEY = ['approvals', 'list'] as const

/** 每页条数（后端默认 50、上限 200）。 */
export const APPROVALS_PAGE_SIZE = 20

const badgeTone: Record<ApprovalListItem['status'], string> = {
  pending: 'bg-amber-50 text-amber-700 ring-amber-200',
  approved_sent: 'bg-emerald-50 text-emerald-700 ring-emerald-200',
  auto_sent: 'bg-sky-50 text-sky-700 ring-sky-200',
  rejected: 'bg-slate-100 text-slate-600 ring-slate-200',
  failed: 'bg-red-50 text-red-700 ring-red-200',
}

const primary =
  'inline-flex items-center justify-center rounded-lg bg-indigo-600 px-3 py-1.5 text-sm font-medium text-white shadow-sm transition hover:bg-indigo-500 disabled:cursor-not-allowed disabled:opacity-60'
const secondary =
  'inline-flex items-center justify-center rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm font-medium text-slate-700 shadow-sm transition hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-60'
const danger =
  'inline-flex items-center justify-center rounded-lg border border-red-200 bg-white px-3 py-1.5 text-sm font-medium text-red-600 shadow-sm transition hover:bg-red-50 disabled:cursor-not-allowed disabled:opacity-60'

/** 把失败映射为文案；`refresh` 表示服务端状态已变，需要重新拉列表。 */
function describeError(error: unknown): { message: string; refresh: boolean } {
  const kind = agentErrorKind(error)
  if (kind === 'alreadyDecided') {
    return { message: t('errors.approvalAlreadyDecided'), refresh: true }
  }
  // 后端安全拦截：只有 Agent 令牌会命中，正常人类会话不应出现。
  if (kind === 'forbiddenApproval') {
    return { message: t('errors.agentForbiddenApproval'), refresh: false }
  }
  if (kind === 'bodyMismatch') {
    return { message: t('approvals.page.errorBodyMismatch'), refresh: false }
  }
  if (kind === 'sendFailed') return { message: t('errors.approvalSendFailed'), refresh: true }
  if (error instanceof UnifoldApiError) {
    if (error.status === 401) return { message: t('errors.invalidCredentials'), refresh: false }
    if (error.status === 429) return { message: t('errors.rateLimited'), refresh: false }
    return { message: error.message, refresh: false }
  }
  return { message: t('errors.network'), refresh: false }
}

function formatTime(ms: number): string {
  return new Date(ms).toLocaleString('zh-CN', { hour12: false })
}

function recipients(item: ApprovalListItem): string {
  return [...item.to, ...item.cc, ...item.bcc].join('、') || t('approvals.card.noRecipients')
}

interface CardProps {
  client: UnifoldClient
  item: ApprovalListItem
  /** 本卡正在进行的操作（显示进度文案）。 */
  busy: Decision | null
  /** 任意审批单处理中时锁住全部按钮，防止重复提交。 */
  locked: boolean
  /** 后端已回 409 ERR_APPROVAL_BODY_MISMATCH：该项永久禁批。 */
  mismatched: boolean
  onDecide: (item: ApprovalListItem, decision: Decision) => void
}

function ApprovalCard({ client, item, busy, locked, mismatched, onDecide }: CardProps) {
  const [expanded, setExpanded] = useState(false)
  // 只有展开全文、勾选已读且内容一致后才可批准；驳回不受限制。
  const [ready, setReady] = useState(false)
  const onReadChange = useCallback((next: boolean) => setReady(next), [])
  useEffect(() => {
    if (mismatched) setReady(false)
  }, [mismatched])
  const sender = item.from_account.display_name
    ? `${item.from_account.display_name} <${item.from_account.email_address}>`
    : item.from_account.email_address
  return (
    <li data-testid="approval-card" className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex min-w-0 items-center gap-2">
          <span
            data-testid="approval-status"
            className={`shrink-0 rounded-full px-2 py-0.5 text-xs font-medium ring-1 ${badgeTone[item.status]}`}
          >
            {approvalStatusLabel(item.status)}
          </span>
          <p className="min-w-0 truncate text-sm font-semibold text-slate-900">
            {item.subject || t('approvals.card.noSubject')}
          </p>
        </div>
        {item.status === 'pending' ? (
          <div className="flex gap-2">
            <button type="button" className={secondary} aria-expanded={expanded} onClick={() => setExpanded((v) => !v)}>
              {expanded ? t('approvals.card.collapse') : t('approvals.card.expand')}
            </button>
            <button type="button" className={primary} disabled={locked || !ready || mismatched} onClick={() => onDecide(item, 'approve')}>
              {busy === 'approve' ? t('approvals.card.approving') : t('approvals.card.approve')}
            </button>
            <button type="button" className={danger} disabled={locked} onClick={() => onDecide(item, 'reject')}>
              {busy === 'reject' ? t('approvals.card.rejecting') : t('approvals.card.reject')}
            </button>
          </div>
        ) : null}
      </div>
      {mismatched ? (
        <p data-testid="approval-card-mismatch" className="mt-2 rounded-lg border-2 border-red-500 bg-red-50 px-3 py-2 text-xs font-medium text-red-700">
          {t('approvals.card.mismatch')}
        </p>
      ) : null}
      <dl className="mt-3 grid gap-x-6 gap-y-1 text-xs text-slate-500 sm:grid-cols-2">
        <div className="flex gap-1">
          <dt className="shrink-0 text-slate-400">{t('approvals.card.from')}</dt>
          <dd className="min-w-0 break-all text-slate-600">{sender}</dd>
        </div>
        <div className="flex gap-1">
          <dt className="shrink-0 text-slate-400">{t('approvals.card.recipients')}</dt>
          <dd className="min-w-0 break-all text-slate-600">{recipients(item)}</dd>
        </div>
        <div className="flex gap-1">
          <dt className="shrink-0 text-slate-400">{t('approvals.card.token')}</dt>
          <dd className="min-w-0 break-all text-slate-600">
            {item.token_name} <span className="font-mono">{`${item.token_prefix}…`}</span>
          </dd>
        </div>
        <div className="flex gap-1">
          <dt className="shrink-0 text-slate-400">{t('approvals.card.createdAt')}</dt>
          <dd className="text-slate-600">{formatTime(item.created_at)}</dd>
        </div>
        {item.sent_at > 0 ? (
          <div className="flex gap-1">
            <dt className="shrink-0 text-slate-400">{t('approvals.card.sentAt')}</dt>
            <dd className="text-slate-600">{formatTime(item.sent_at)}</dd>
          </div>
        ) : null}
      </dl>
      {/* auto_sent：令牌开启了免确认直发；列表接口不返回当日额度，故只标注方式与令牌前缀。 */}
      {item.status === 'auto_sent' ? (
        <p className="mt-2 text-xs text-sky-700">
          {t('approvals.card.autoSent', { prefix: item.token_prefix })}
        </p>
      ) : null}
      {/* failed：error_message 由后端脱敏（不含凭据与 SMTP 原始细节），前端原样展示。 */}
      {item.status === 'failed' && item.error_message ? (
        <p data-testid="approval-error" className="mt-2 break-all rounded-lg bg-red-50 px-3 py-2 text-xs text-red-700">
          {t('approvals.card.failureReason', { message: item.error_message })}
        </p>
      ) : null}
      {expanded && item.status === 'pending' ? (
        <div className="mt-3">
          <ApprovalFullBody client={client} id={item.id} onReadChange={onReadChange} />
        </div>
      ) : (
        <p className="mt-3 line-clamp-3 whitespace-pre-line rounded-lg bg-slate-50 px-3 py-2 text-sm text-slate-600">
          {item.body_preview || t('approvals.card.noBody')}
        </p>
      )}
    </li>
  )
}

/** 发信待确认队列：AI 提交的 pending 发信请求，由人类一键批准或驳回。 */
export function ApprovalsPage({ client }: ApprovalsPageProps) {
  const queryClient = useQueryClient()
  const [notice, setNotice] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [filter, setFilter] = useState<ApprovalFilter>('pending')
  // 后端判定「内容不一致」的审批单 id；记住后该项批准按钮一直禁用。
  const [mismatchedIds, setMismatchedIds] = useState<ReadonlySet<string>>(() => new Set())

  // 后端按 created_at 倒序返回；一页不满 PAGE_SIZE 即视为没有下一页（接口不回总数）。
  const pending = useInfiniteQuery({
    queryKey: [...APPROVALS_KEY, filter],
    queryFn: ({ pageParam }) =>
      client.listApprovals({
        status: filter === 'all' ? undefined : filter,
        limit: APPROVALS_PAGE_SIZE,
        offset: pageParam > 0 ? pageParam : undefined,
      }),
    initialPageParam: 0,
    getNextPageParam: (last, pages) =>
      last.approvals.length < APPROVALS_PAGE_SIZE
        ? undefined
        : pages.reduce((sum, page) => sum + page.approvals.length, 0),
    staleTime: 10_000,
  })

  const refresh = () => void queryClient.invalidateQueries({ queryKey: APPROVALS_KEY })

  const decide = useMutation({
    mutationFn: ({ id, decision }: { id: string; decision: Decision }) =>
      decision === 'approve' ? client.approveApproval(id) : client.rejectApproval(id),
    onSuccess: (_result, { decision }) => {
      setError(null)
      setNotice(decision === 'approve' ? t('approvals.page.approved') : t('approvals.page.rejected'))
      refresh()
    },
    onError: (cause, { id, decision }) => {
      if (decision === 'approve' && agentErrorKind(cause) === 'bodyMismatch') {
        setMismatchedIds((prev) => new Set(prev).add(id))
      }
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

  function onFilter(next: ApprovalFilter) {
    setNotice(null)
    setError(null)
    setFilter(next)
  }

  const list = pending.data?.pages.flatMap((page) => page.approvals) ?? []
  const busyId = decide.isPending ? decide.variables?.id : undefined

  return (
    <section className="space-y-6">
      <header>
        <h1 className="text-2xl font-semibold tracking-tight text-slate-900">
          {t('approvals.page.title')}
        </h1>
        <p className="mt-2 text-sm text-slate-500">{t('approvals.page.subtitle')}</p>
      </header>

      <ApprovalStatusFilter value={filter} onChange={onFilter} />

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

      {pending.isLoading ? (
        <p className="text-sm text-slate-500">{t('approvals.page.loading')}</p>
      ) : null}

      {pending.isError ? (
        <div role="alert" className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">
          <p>{describeError(pending.error).message}</p>
          <button type="button" className={`${secondary} mt-2`} onClick={() => void pending.refetch()}>
            {t('approvals.page.retry')}
          </button>
        </div>
      ) : null}

      {!pending.isLoading && !pending.isError && list.length === 0 ? (
        <div className="rounded-xl border border-dashed border-slate-300 bg-white px-6 py-12 text-center">
          {filter === 'pending' ? (
            <>
              <p className="text-sm font-medium text-slate-700">{t('approvals.page.emptyPendingTitle')}</p>
              <p className="mt-1 text-sm text-slate-500">{t('approvals.page.emptyPendingHint')}</p>
            </>
          ) : (
            <p className="text-sm font-medium text-slate-700">{t('approvals.page.emptyFiltered')}</p>
          )}
        </div>
      ) : null}

      <ul className="space-y-3">
        {list.map((item) => (
          <ApprovalCard
            key={item.id}
            client={client}
            item={item}
            busy={busyId === item.id ? (decide.variables?.decision ?? null) : null}
            locked={decide.isPending}
            mismatched={mismatchedIds.has(item.id)}
            onDecide={onDecide}
          />
        ))}
      </ul>

      {!pending.isError ? (
        <LoadMoreButton
          loaded={list.length}
          hasMore={pending.hasNextPage}
          loading={pending.isFetchingNextPage}
          onLoadMore={() => void pending.fetchNextPage()}
        />
      ) : null}
    </section>
  )
}
