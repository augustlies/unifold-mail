import {
  agentErrorKind, type ApprovalListItem, type ParsedEvent, type UnifoldClient,
} from '@unifold/shared'
import { useQueryClient } from '@tanstack/react-query'
import { Loader2 } from 'lucide-react'
import { useCallback, useEffect, useRef, useState } from 'react'
import { t } from '../appI18n'
import { joinDisplayList } from '../lib/listText'
import { openApprovalsView } from './PendingApprovals'
import { Alert, AlertDescription, AlertTitle } from './ui/alert'
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription,
  AlertDialogFooter, AlertDialogHeader, AlertDialogTitle, AlertDialogTrigger,
} from './ui/alert-dialog'
import { Badge } from './ui/badge'
import { Button, buttonVariants } from './ui/button'

export interface ApprovalToastBannerProps {
  client: UnifoldClient
  /** 在审批页（view=approvals）时隐藏弹窗，只保留后台 SSE 刷新角标。 */
  hidden?: boolean
  /** `toast` 为右下角浮层（移动端默认），`dock` 为桌面端工作区底部停靠条（不遮挡阅读正文与操作按钮）。 */
  layout?: 'toast' | 'dock'
  /** 挂载时立即拉取一次 pending 审批列表（AppShell 启用，避免仅依赖 SSE 握手才显示）。 */
  preloadOnMount?: boolean
}

/** 横幅队列里的一条待批请求：取自 approval.pending 事件负载或 pending 列表。 */
type BannerItem = Pick<ApprovalListItem, 'id' | 'subject' | 'to' | 'cc'> & {
  from: string
  createdAt?: number
  /** 正文摘要；事件负载不带正文，展开时再从 pending 列表补。 */
  preview?: string
}

/** 补拉 pending 列表的条数（后端上限 200）。 */
const PENDING_FETCH_LIMIT = 200
/** 操作反馈提示停留时长。 */
export const BANNER_NOTICE_MS = 4000
/** 与 ApprovalsPage 共用的缓存前缀，横幅处理后让审批页同步刷新。 */
const APPROVALS_KEY = ['approvals', 'list'] as const
/** 审批单已被处理（任一端批准/驳回/发送失败）的事件，收到即移出队列。 */
const DECIDED_EVENTS = new Set(['approval.approved', 'approval.rejected', 'approval.failed'])

function strings(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((v): v is string => typeof v === 'string') : []
}

/** 从 approval.pending 事件负载取出横幅字段；缺 approval_id 视为无效帧。 */
function fromEvent(event: ParsedEvent): BannerItem | null {
  const data = event.data.data ?? {}
  const id = data.approval_id
  if (typeof id !== 'string' || !id) return null
  return {
    id,
    from: typeof data.from_address === 'string' ? data.from_address : '',
    to: strings(data.to),
    cc: strings(data.cc),
    subject: typeof data.subject === 'string' ? data.subject : '',
    createdAt: typeof data.created_at === 'number' ? data.created_at : Date.now(),
  }
}

function fromListItem(item: ApprovalListItem): BannerItem {
  return {
    id: item.id, from: item.from_account.email_address, to: item.to, cc: item.cc,
    subject: item.subject, createdAt: item.created_at, preview: item.body_preview,
  }
}

function describeError(error: unknown): string {
  if (agentErrorKind(error) === 'forbiddenApproval') return t('errors.agentForbiddenApproval')
  return t('errors.generic')
}

/**
 * 全局「AI 发信待确认」提醒横幅：自带 SSE 订阅（复用 client.subscribeEvents）与右上角定位，
 * 宿主页面一行挂载即可。每次（重）连上后补拉 pending 列表，补齐断线期间错过的请求。
 */
export function ApprovalToastBanner({ client, hidden = false, layout = 'toast', preloadOnMount = false }: ApprovalToastBannerProps) {
  const queryClient = useQueryClient()
  const [queue, setQueue] = useState<BannerItem[]>([])
  const [expanded, setExpanded] = useState(false)
  const [busy, setBusy] = useState(false)
  const [leaving, setLeaving] = useState(false)
  const [notice, setNotice] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  /** 见过的 approval_id，同一请求不重复弹卡（处理后也保留，防止补拉时复活）。 */
  const seen = useRef(new Set<string>())
  const alive = useRef(true)
  const noticeTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const leaveTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)

  const enqueue = useCallback((items: BannerItem[]) => {
    const fresh = items.filter((item) => !seen.current.has(item.id))
    if (fresh.length === 0) return
    for (const item of fresh) seen.current.add(item.id)
    setQueue((prev) => [...prev, ...fresh].sort((a, b) => (a.createdAt ?? 0) - (b.createdAt ?? 0)))
  }, [])

  const remove = useCallback((id: string) => {
    setQueue((prev) => prev.filter((item) => item.id !== id))
    setExpanded(false)
    setError(null)
  }, [])

  /** 拉 pending 列表：新请求入队，已在队列中的补上正文摘要。 */
  const loadPending = useCallback(async () => {
    try {
      const result = await client.listApprovals({ status: 'pending', limit: PENDING_FETCH_LIMIT })
      if (!alive.current) return
      const items = result.approvals.map(fromListItem)
      const previews = new Map(items.map((item) => [item.id, item.preview]))
      setQueue((prev) => prev.map((item) => (
        item.preview === undefined && previews.has(item.id) ? { ...item, preview: previews.get(item.id) } : item
      )))
      // 列表倒序返回，按提交先后入队。
      enqueue(items.reverse())
    } catch {
      // 补拉失败不打扰用户：实时事件照常到达，下次重连会再补。
    }
  }, [client, enqueue])

  useEffect(() => {
    alive.current = true
    if (preloadOnMount) void loadPending()
    const subscription = client.subscribeEvents(
      (event) => {
        const type = event.data.type ?? event.type
        if (type === 'approval.pending') {
          const item = fromEvent(event)
          if (item) enqueue([item])
          void queryClient.invalidateQueries({ queryKey: APPROVALS_KEY })
        } else if (DECIDED_EVENTS.has(type)) {
          const id = event.data.data?.approval_id
          if (typeof id === 'string') remove(id)
        }
      },
      { onOpen: () => void loadPending() },
    )
    return () => {
      alive.current = false
      subscription.close()
      if (noticeTimer.current !== undefined) clearTimeout(noticeTimer.current)
      if (leaveTimer.current !== undefined) clearTimeout(leaveTimer.current)
    }
  }, [client, enqueue, loadPending, preloadOnMount, queryClient, remove])

  /** 短暂提示操作结果，定时消失（同时清掉残留的失败提示）。 */
  const flash = (message: string) => {
    setNotice(message)
    if (noticeTimer.current !== undefined) clearTimeout(noticeTimer.current)
    noticeTimer.current = setTimeout(() => {
      setNotice(null)
      setError(null)
    }, BANNER_NOTICE_MS)
  }

  const head = queue[0]

  const fadeOutAndRemove = (id: string, after?: () => void) => {
    const reduced = typeof window !== 'undefined' && typeof window.matchMedia === 'function'
      && window.matchMedia('(prefers-reduced-motion: reduce)').matches
    if (reduced) {
      remove(id)
      after?.()
      return
    }
    setLeaving(true)
    if (leaveTimer.current !== undefined) clearTimeout(leaveTimer.current)
    leaveTimer.current = setTimeout(() => {
      if (!alive.current) return
      setLeaving(false)
      remove(id)
      after?.()
    }, 200)
  }

  async function reject() {
    if (!head || busy || leaving) return
    setBusy(true)
    setError(null)
    try {
      await client.rejectApproval(head.id)
      if (!alive.current) return
      fadeOutAndRemove(head.id, () => flash(t('approvals.banner.rejected')))
    } catch (cause) {
      if (!alive.current) return
      if (agentErrorKind(cause) === 'alreadyDecided') {
        remove(head.id)
        flash(t('approvals.banner.handledElsewhere'))
      } else {
        setError(describeError(cause))
      }
    } finally {
      if (alive.current) {
        setBusy(false)
        void queryClient.invalidateQueries({ queryKey: APPROVALS_KEY })
      }
    }
  }

  function toggleExpand() {
    if (!expanded && head && head.preview === undefined) void loadPending()
    setExpanded((value) => !value)
  }

  if (hidden || (!head && !notice && !error)) return null

  const recipients = head
    ? joinDisplayList([...head.to, ...head.cc]) || t('approvals.banner.noRecipients')
    : ''

  const isDock = layout === 'dock'

  return (
    <div className={isDock
      ? 'shrink-0 space-y-2 border-t border-border/70 bg-background/40 px-4 py-2.5'
      : 'fixed bottom-[calc(4.5rem+env(safe-area-inset-bottom))] left-4 right-4 z-50 space-y-2 sm:left-auto sm:w-[min(26rem,calc(100vw-2rem))] lg:bottom-[calc(1rem+env(safe-area-inset-bottom))]'}>
      {head ? (
        <Alert
          data-testid="approval-toast"
          className={`${isDock
            ? 'rounded-row border-0 bg-porcelain-raised p-3 shadow-porcelain-raised'
            : 'porcelain-glass rounded-slab border-[color:var(--glass-border)] p-4 shadow-porcelain-float'} transition-opacity duration-200 motion-reduce:transition-none ${
            leaving ? 'opacity-0' : 'opacity-100'
          }`}
        >
          <div className={isDock ? 'flex flex-col gap-2 lg:flex-row lg:items-center lg:justify-between lg:gap-4' : ''}>
            <div className={isDock ? 'min-w-0 flex-1' : ''}>
              <div className="flex items-center justify-between gap-2 lg:justify-start">
                <AlertTitle className="mb-0 text-sm font-semibold text-foreground">{t('approvals.banner.title')}</AlertTitle>
                {queue.length > 1 ? (
                  <Badge data-testid="approval-toast-count" variant="warning" className="shrink-0 tabular-nums">
                    {t('banner.queueCount', { count: queue.length })}
                  </Badge>
                ) : null}
              </div>
              <AlertDescription className={isDock ? 'mt-1 flex flex-wrap items-baseline gap-x-2.5 gap-y-0.5' : ''}>
                <p className={isDock ? 'min-w-0 text-xs leading-5 text-foreground' : 'mt-2 break-all text-sm text-foreground'}>
                  {t('approvals.banner.request', {
                    from: head.from || t('approvals.banner.unknownMailbox'),
                    recipients,
                    subject: head.subject || t('approvals.banner.noSubject'),
                  })}
                </p>
                <Button type="button" variant="link" size="sm"
                  className={isDock ? 'h-auto shrink-0 px-0 text-xs text-foreground underline underline-offset-2' : 'mt-1 h-auto px-0 text-xs text-accent'}
                  onClick={toggleExpand}>
                  {expanded ? t('approvals.banner.collapsePreview') : t('approvals.banner.preview')}
                </Button>
              </AlertDescription>
            </div>
            <div className={isDock ? 'flex shrink-0 items-center justify-end gap-2' : 'mt-3 flex justify-end gap-3'}>
              <AlertDialog>
                <AlertDialogTrigger asChild>
                  <Button type="button" variant="outline" shape="pill" size={isDock ? 'sm' : 'default'} className={isDock ? 'h-8' : 'h-10'} disabled={busy || leaving}>
                    {busy ? <Loader2 strokeWidth={1.75} className="animate-spin" aria-hidden="true" /> : null}
                    {busy ? t('approvals.banner.rejecting') : t('approvals.banner.reject')}
                  </Button>
                </AlertDialogTrigger>
                <AlertDialogContent>
                  <AlertDialogHeader>
                    <AlertDialogTitle>{t('approvals.card.rejectConfirmTitle')}</AlertDialogTitle>
                    <AlertDialogDescription>{t('approvals.card.rejectConfirmBody')}</AlertDialogDescription>
                  </AlertDialogHeader>
                  <AlertDialogFooter className="gap-3 sm:space-x-0">
                    <AlertDialogCancel className="mt-0 h-10 sm:h-9">{t('approvals.card.cancel')}</AlertDialogCancel>
                    <AlertDialogAction
                      className={buttonVariants({ variant: 'destructive', className: 'h-10 sm:h-9' })}
                      onClick={() => void reject()}
                    >
                      {t('approvals.card.rejectConfirm')}
                    </AlertDialogAction>
                  </AlertDialogFooter>
                </AlertDialogContent>
              </AlertDialog>
              {/* 横幅不提供批准：批准只能在审批页读完全文后进行。 */}
              <Button
                type="button"
                shape="pill"
                size={isDock ? 'sm' : 'default'}
                className={isDock ? 'h-8' : 'h-10'}
                disabled={busy || leaving}
                onClick={() => {
                  const id = head.id
                  remove(id)
                  openApprovalsView(id)
                }}
              >
                {t('approvals.banner.review')}
              </Button>
            </div>
          </div>
          {expanded ? (
            <p data-testid="approval-toast-preview"
              className={isDock
                ? 'mt-2 max-h-28 overflow-y-auto whitespace-pre-line rounded-md bg-muted/70 px-3 py-2 text-xs leading-relaxed text-muted-foreground'
                : 'mt-2 line-clamp-6 whitespace-pre-line rounded-md bg-muted/70 px-3 py-2 text-sm text-muted-foreground'}>
              {head.preview === undefined
                ? t('approvals.banner.loadingBody')
                : head.preview || t('approvals.banner.noBody')}
            </p>
          ) : null}
        </Alert>
      ) : null}
      {notice ? (
        <Alert role="status" className={isDock ? 'border-success/40 bg-success-soft py-2 text-success' : 'border-success/40 bg-success-soft text-success shadow-lg'}>
          <AlertDescription>{notice}</AlertDescription>
        </Alert>
      ) : null}
      {error ? (
        <Alert variant="destructive" data-testid="approval-toast-error" className={isDock ? 'bg-card py-2' : 'bg-card shadow-lg'}>
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      ) : null}
    </div>
  )
}
