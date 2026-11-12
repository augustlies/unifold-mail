import { UnifoldApiError, agentErrorKind, type AuditLogEntry, type UnifoldClient } from '@unifold/shared'
import { useInfiniteQuery } from '@tanstack/react-query'
import { FileText } from 'lucide-react'
import { useState } from 'react'
import { t } from '../appI18n'
import { Alert, AlertDescription } from '../components/ui/alert'
import { Badge } from '../components/ui/badge'
import { Button } from '../components/ui/button'
import { Input } from '../components/ui/input'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '../components/ui/table'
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

const actorBadgeVariant: Record<string, 'secondary' | 'outline' | 'success'> = {
  user: 'secondary',
  agent_token: 'outline',
  system: 'success',
}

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
    <div className="mt-1.5">
      <button
        type="button"
        aria-expanded={open}
        className="text-xs font-medium text-accent hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        onClick={() => setOpen((value) => !value)}
      >
        {open ? t('audit.row.collapseDetail') : t('audit.row.expandDetail')}
      </button>
      {open ? (
        <pre
          data-testid="audit-detail"
          className="mt-1.5 max-h-64 overflow-auto whitespace-pre-wrap break-all rounded-md border border-border bg-muted px-3 py-2 font-mono text-xs text-muted-foreground"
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
    <TableRow data-testid="audit-row" className="hover:bg-muted/60">
      <TableCell className="py-3 align-top">
        <Badge data-testid="audit-actor" variant={actorBadgeVariant[entry.actor_type] ?? 'secondary'}>
          {actorLabel(entry.actor_type)}
        </Badge>
      </TableCell>
      <TableCell className="py-3 align-top">
        <div className="font-medium text-foreground">
          {actionLabel(entry.action)}
          <span className="ml-2 font-mono text-xs font-normal text-faint">{entry.action}</span>
        </div>
        <DetailBlock raw={entry.detail_json} />
      </TableCell>
      <TableCell className="py-3 align-top text-xs text-muted-foreground">
        <span className="sr-only">{t('audit.row.actor')}</span>
        {token ? (
          <>
            {token.name || t('audit.row.unnamedToken')}
            {token.prefix ? <span className="ml-1 font-mono">{`${token.prefix}…`}</span> : null}
          </>
        ) : (
          <span className="font-mono">{entry.actor_id || '—'}</span>
        )}
      </TableCell>
      <TableCell className="py-3 align-top text-xs text-muted-foreground">
        <span className="sr-only">{t('audit.row.target')}</span>
        {entry.target_type || '—'}
        {entry.target_id ? <span className="ml-1 font-mono">{entry.target_id}</span> : null}
      </TableCell>
      <TableCell className="py-3 align-top font-mono text-xs text-muted-foreground">
        <span className="sr-only">{t('audit.row.ip')}</span>
        {entry.ip_address || '—'}
      </TableCell>
      <TableCell className="py-3 align-top text-right text-xs text-muted-foreground tabular-nums whitespace-nowrap">
        <time>{formatTime(entry.created_at)}</time>
      </TableCell>
    </TableRow>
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
        <h1 className="font-serif text-xl font-bold tracking-tight text-foreground">{t('audit.page.title')}</h1>
        <p className="mt-1.5 text-sm text-muted-foreground">{t('audit.page.subtitle')}</p>
      </header>

      <div className="flex flex-wrap items-center gap-3">
        <div role="tablist" aria-label={t('audit.page.actorFilterLabel')} className="flex flex-wrap gap-2">
          {AUDIT_ACTOR_FILTERS.map((option) => {
            const selected = option.value === actor
            return (
              <Button
                key={option.value}
                type="button"
                role="tab"
                size="sm"
                variant={selected ? 'default' : 'outline'}
                aria-selected={selected}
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

      {!logs.isLoading && !logs.isError && all.length === 0 ? (
        <div className="flex flex-col items-center rounded-md border border-dashed border-border bg-card px-6 py-12 text-center">
          <FileText className="mb-3 h-8 w-8 text-muted-foreground" />
          <p className="text-sm font-medium text-foreground">{t('audit.page.emptyTitle')}</p>
          <p className="mt-1 text-sm text-muted-foreground">{t('audit.page.emptyHint')}</p>
        </div>
      ) : null}

      {!logs.isLoading && !logs.isError && all.length > 0 && visible.length === 0 ? (
        <p className="text-sm text-muted-foreground">{t('audit.page.noMatch')}</p>
      ) : null}

      {visible.length > 0 ? (
        <div className="rounded-md border border-border bg-card">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>{t('audit.row.actor')}</TableHead>
                <TableHead>{t('audit.page.title')}</TableHead>
                <TableHead>{t('audit.row.actor')}</TableHead>
                <TableHead>{t('audit.row.target')}</TableHead>
                <TableHead>{t('audit.row.ip')}</TableHead>
                <TableHead className="text-right">UTC</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {visible.map((entry) => (
                <AuditRow key={entry.id} entry={entry} />
              ))}
            </TableBody>
          </Table>
        </div>
      ) : null}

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
