import {
  UnifoldApiError, agentErrorKind, type ApprovalListItem, type UnifoldClient,
} from '@unifold/shared'
import { useInfiniteQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import { Inbox } from 'lucide-react'
import { useState } from 'react'
import { t } from '../appI18n'
import { KiroweenEmptyArt } from '../components/kiroween/KiroweenEmptyArt'
import { useSkin } from '../lib/skin'
import { Alert, AlertDescription } from '../components/ui/alert'
import { Button } from '../components/ui/button'
import { Card } from '../components/ui/card'
import { Skeleton } from '../components/ui/skeleton'
import { ApprovalCard, type ApprovalDecision } from './ApprovalCard'
import { APPROVAL_FILTERS, ApprovalStatusFilter, LoadMoreButton, type ApprovalFilter } from './ApprovalStatusFilter'
import { useApprovalHighlight } from './useApprovalHighlight'

export interface ApprovalsPageProps {
  client: UnifoldClient
  /** 放进设置页对话框时为 true：不渲染页面大标题与副标题（对话框已有标题）。 */
  embedded?: boolean
}

type Decision = ApprovalDecision

/** 所有审批列表缓存的公共前缀；批准/驳回后按前缀失效，当前筛选立即重拉。 */
const APPROVALS_KEY = ['approvals', 'list'] as const

/** 每页条数（后端默认 50、上限 200）。 */
export const APPROVALS_PAGE_SIZE = 20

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

/** 发信待确认队列：AI 提交的 pending 发信请求，由人类一键批准或驳回。 */
export function ApprovalsPage({ client, embedded = false }: ApprovalsPageProps) {
  const queryClient = useQueryClient()
  const [notice, setNotice] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [filter, setFilter] = useState<ApprovalFilter>('pending')
  const haunted = useSkin() === 'kiroween'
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
  const { highlightedId } = useApprovalHighlight({
    filter,
    setFilter,
    list,
    isLoading: pending.isLoading,
    isFetchingNextPage: pending.isFetchingNextPage,
    hasNextPage: pending.hasNextPage,
    fetchNextPage: pending.fetchNextPage,
    onMissing: setError,
  })

  const activeFilter = APPROVAL_FILTERS.find((option) => option.value === filter)

  return (
    <section className="space-y-6">
      {embedded ? null : (
        <header className="space-y-2">
          <h1 className="font-serif text-xl font-bold leading-tight tracking-[.01em] text-foreground">
            {t(activeFilter ? activeFilter.labelKey : 'approvals.page.title')}
          </h1>
          <p className="text-sm text-muted-foreground">{t('approvals.page.subtitle')}</p>
        </header>
      )}

      <ApprovalStatusFilter value={filter} onChange={onFilter} />

      {notice ? (
        <Alert role="status" className="border-success/40 bg-success-soft text-success">
          <AlertDescription>{notice}</AlertDescription>
        </Alert>
      ) : null}
      {error ? (
        <Alert variant="destructive">
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      ) : null}

      {pending.isLoading ? (
        <div data-testid="approvals-loading" aria-busy="true" className="space-y-3">
          <span className="sr-only">{t('approvals.page.loading')}</span>
          {[0, 1, 2].map((key) => (
            <Card key={key} className="space-y-3 p-4">
              <Skeleton className="h-4 w-1/3" />
              <Skeleton className="h-3 w-2/3" />
              <Skeleton className="h-12 w-full" />
            </Card>
          ))}        </div>
      ) : null}

      {pending.isError ? (
        <Alert variant="destructive">
          <AlertDescription>
            <p>{describeError(pending.error).message}</p>
            <Button type="button" variant="outline" size="sm" className="mt-2" onClick={() => void pending.refetch()}>
              {t('approvals.page.retry')}
            </Button>
          </AlertDescription>
        </Alert>
      ) : null}

      {!pending.isLoading && !pending.isError && list.length === 0 ? (
        <Card data-testid="approvals-empty" className="flex flex-col items-center gap-2 px-6 py-12 text-center">
          {haunted ? <KiroweenEmptyArt kind="approvals" /> : (
            <span className="mb-1 grid h-11 w-11 place-items-center rounded-full bg-muted text-muted-foreground shadow-porcelain-btn">
              <Inbox size={24} strokeWidth={1.75} aria-hidden="true" />
            </span>
          )}
          {filter === 'pending' ? (
            <>
              <p className="text-sm font-medium text-foreground">{t(haunted ? 'kiroween.empty.approvals.title' : 'approvals.page.emptyPendingTitle')}</p>
              <p className="text-sm text-muted-foreground">{t(haunted ? 'kiroween.empty.approvals.hint' : 'approvals.page.emptyPendingHint')}</p>
            </>
          ) : (
            <p className="text-sm font-medium text-foreground">{t('approvals.page.emptyFiltered')}</p>
          )}
        </Card>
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
            highlighted={highlightedId === item.id}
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
