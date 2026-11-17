import { UnifoldApiError, agentErrorKind, type UnifoldClient } from '@unifold/shared'
import { useInfiniteQuery } from '@tanstack/react-query'
import { FileText } from 'lucide-react'
import { useState } from 'react'
import { t } from '../appI18n'
import { AUDIT_DETAIL_MAX_CHARS, AuditLogEntry } from '../components/AuditLogEntry'
import { Alert, AlertDescription } from '../components/ui/alert'
import { Button } from '../components/ui/button'
import { Input } from '../components/ui/input'
import { cn } from '../lib/utils'
import { LoadMoreButton } from './ApprovalStatusFilter'

export { AUDIT_DETAIL_MAX_CHARS }

export interface AuditLogsPageProps {
  client: UnifoldClient
  /** 放进设置页对话框时为 true：不渲染页面大标题与副标题（对话框已有标题）。 */
  embedded?: boolean
}

/** 每页条数（后端默认 50、上限 200）。 */
export const AUDIT_PAGE_SIZE = 20

/** 执行者类型筛选：`all` 不带参数，其余按 actor_type 过滤。 */
export type AuditActorFilter = 'all' | 'user' | 'agent_token'

export const AUDIT_ACTOR_FILTERS: ReadonlyArray<{ value: AuditActorFilter; labelKey: string }> = [
  { value: 'all', labelKey: 'audit.actor.all' },
  { value: 'user', labelKey: 'audit.actor.user' },
  { value: 'agent_token', labelKey: 'audit.actor.agent_token' },
]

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

/**
 * 安全审计日志：登录事件、主密钥备份确认与 AI 令牌的每次工具/API 调用，
 * 按时间倒序分页展示。动作关键词由后端 `action` 参数筛选并按筛选结果分页。
 */
export function AuditLogsPage({ client, embedded = false }: AuditLogsPageProps) {
  const [actor, setActor] = useState<AuditActorFilter>('all')
  const [keyword, setKeyword] = useState('')
  const trimmedAction = keyword.trim()

  const logs = useInfiniteQuery({
    queryKey: ['audit-logs', 'list', trimmedAction],
    queryFn: ({ pageParam }) =>
      client.listAuditLogs({
        limit: AUDIT_PAGE_SIZE,
        offset: pageParam > 0 ? pageParam : undefined,
        action: trimmedAction || undefined,
      }),
    initialPageParam: 0,
    getNextPageParam: (last, pages) =>
      last.audit_logs.length < AUDIT_PAGE_SIZE
        ? undefined
        : pages.reduce((sum, page) => sum + page.audit_logs.length, 0),
    staleTime: 10_000,
  })

  const all = logs.data?.pages.flatMap((page) => page.audit_logs) ?? []
  const visible = actor === 'all' ? all : all.filter((entry) => entry.actor_type === actor)

  return (
    <section className="space-y-6">
      {embedded ? null : (
        <header className="space-y-1.5">
          <h1 className="font-serif text-xl font-bold leading-tight tracking-[.01em] text-foreground">
            {t('audit.page.title')}
          </h1>
          <p className="text-sm text-muted-foreground">{t('audit.page.subtitle')}</p>
        </header>
      )}

      <div className="flex flex-wrap items-center gap-3">
        {/* 执行者筛选：内凹暖釉瓷槽里放凸起白瓷片，选中态靠厚度而非彩色粗边框。 */}
        <div
          role="tablist"
          aria-label={t('audit.page.actorFilterLabel')}
          className="inline-flex flex-wrap items-center gap-1 rounded-full bg-muted p-1 [box-shadow:inset_0_1px_2px_0_rgb(var(--porcelain-shadow-rgb)/0.12)]"
        >
          {AUDIT_ACTOR_FILTERS.map((option) => {
            const selected = option.value === actor
            return (
              <Button
                key={option.value}
                type="button"
                role="tab"
                size="sm"
                variant={selected ? 'outline' : 'ghost'}
                aria-selected={selected}
                className={cn(
                  'h-8 rounded-full px-3 text-xs font-medium',
                  !selected && 'text-muted-foreground hover:text-foreground',
                )}
                onClick={() => setActor(option.value)}
              >
                {t(option.labelKey)}
              </Button>
            )
          })}
        </div>
        <Input
          type="search"
          aria-label={t('audit.page.keywordLabel')}
          placeholder={t('audit.page.keywordPlaceholder')}
          value={keyword}
          onChange={(event) => setKeyword(event.target.value)}
          className="min-w-56 flex-1"
        />
      </div>

      {logs.isLoading ? <p className="text-sm text-muted-foreground">{t('audit.page.loading')}</p> : null}

      {logs.isError ? (
        <Alert variant="destructive">
          <AlertDescription className="space-y-2">
            <p>{describeError(logs.error)}</p>
            <Button type="button" variant="outline" size="sm" onClick={() => void logs.refetch()}>
              {t('audit.page.retry')}
            </Button>
          </AlertDescription>
        </Alert>
      ) : null}

      {!logs.isLoading && !logs.isError && all.length === 0 && !trimmedAction ? (
        <div className="flex flex-col items-center rounded-card bg-card px-6 py-12 text-center shadow-porcelain">
          <span className="grid h-11 w-11 place-items-center rounded-full bg-muted text-muted-foreground shadow-porcelain-btn">
            <FileText aria-hidden="true" className="h-5 w-5" strokeWidth={1.75} />
          </span>
          <p className="mt-3 text-sm font-medium text-foreground">{t('audit.page.emptyTitle')}</p>
          <p className="mt-1 text-sm text-muted-foreground">{t('audit.page.emptyHint')}</p>
        </div>
      ) : null}

      {!logs.isLoading && !logs.isError && visible.length === 0 && (all.length > 0 || trimmedAction !== '') ? (
        <p className="text-sm text-muted-foreground">{t('audit.page.noMatch')}</p>
      ) : null}

      {visible.length > 0 ? (
        <div className="space-y-3">
          {visible.map((entry) => (
            <AuditLogEntry key={entry.id} entry={entry} />
          ))}
        </div>
      ) : null}

      {!logs.isError ? (
        <LoadMoreButton
          loaded={visible.length}
          hasMore={logs.hasNextPage}
          loading={logs.isFetchingNextPage}
          onLoadMore={() => void logs.fetchNextPage()}
        />
      ) : null}
    </section>
  )
}
