import {
  agentErrorKind, type ApprovalListItem, type ParsedEvent, type UnifoldClient,
} from '@unifold/shared'
import { useQueryClient } from '@tanstack/react-query'
import { useCallback, useEffect, useRef, useState } from 'react'
import { t } from '../appI18n'
import { openSecurityTab } from './SecuritySettingsTabs'

export interface ApprovalToastBannerProps {
  client: UnifoldClient
}

/** 横幅队列里的一条待批请求：取自 approval.pending 事件负载或 pending 列表。 */
type BannerItem = Pick<ApprovalListItem, 'id' | 'subject' | 'to' | 'cc'> & {
  from: string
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
  }
}

function fromListItem(item: ApprovalListItem): BannerItem {
  return {
    id: item.id, from: item.from_account.email_address, to: item.to, cc: item.cc,
    subject: item.subject, preview: item.body_preview,
  }
}

function describeError(error: unknown): string {
  if (agentErrorKind(error) === 'forbiddenApproval') return t('errors.agentForbiddenApproval')
  return t('errors.generic')
}

const primary =
  'rounded-lg bg-indigo-600 px-3 py-1.5 text-sm font-medium text-white shadow-sm hover:bg-indigo-500 disabled:cursor-not-allowed disabled:opacity-60'
const danger =
  'rounded-lg border border-red-200 bg-white px-3 py-1.5 text-sm font-medium text-red-600 hover:bg-red-50 disabled:cursor-not-allowed disabled:opacity-60'

/**
 * 全局「AI 发信待确认」提醒横幅：自带 SSE 订阅（复用 client.subscribeEvents）与右上角定位，
 * 宿主页面一行挂载即可。每次（重）连上后补拉 pending 列表，补齐断线期间错过的请求。
 */
export function ApprovalToastBanner({ client }: ApprovalToastBannerProps) {
  const queryClient = useQueryClient()
  const [queue, setQueue] = useState<BannerItem[]>([])
  const [expanded, setExpanded] = useState(false)
  const [busy, setBusy] = useState(false)
  const [notice, setNotice] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  /** 见过的 approval_id，同一请求不重复弹卡（处理后也保留，防止补拉时复活）。 */
  const seen = useRef(new Set<string>())
  const alive = useRef(true)
  const noticeTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)

  const enqueue = useCallback((items: BannerItem[]) => {
    const fresh = items.filter((item) => !seen.current.has(item.id))
    if (fresh.length === 0) return
    for (const item of fresh) seen.current.add(item.id)
    setQueue((prev) => [...prev, ...fresh])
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
    }
  }, [client, enqueue, loadPending, queryClient, remove])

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

  async function reject() {
    if (!head || busy) return
    setBusy(true)
    setError(null)
    try {
      await client.rejectApproval(head.id)
      if (!alive.current) return
      remove(head.id)
      flash(t('approvals.banner.rejected'))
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

  if (!head && !notice && !error) return null

  const recipients = head
    ? [...head.to, ...head.cc].join('、') || t('approvals.banner.noRecipients')
    : ''

  return (
    <div className="fixed right-4 top-4 z-50 w-[min(26rem,calc(100vw-2rem))] space-y-2">
      {head ? (
        <div
          role="alert"
          data-testid="approval-toast"
          className="rounded-xl border border-amber-300 bg-white p-4 shadow-lg ring-1 ring-amber-100"
        >
          <div className="flex items-start justify-between gap-2">
            <p className="text-sm font-semibold text-slate-900">{t('approvals.banner.title')}</p>
            {queue.length > 1 ? (
              <span data-testid="approval-toast-count" className="shrink-0 rounded-full bg-amber-100 px-2 py-0.5 text-xs font-medium text-amber-800">
                {t('approvals.banner.count', { count: queue.length })}
              </span>
            ) : null}
          </div>
          <p className="mt-2 break-all text-sm text-slate-700">
            {t('approvals.banner.request', {
              from: head.from || t('approvals.banner.unknownMailbox'),
              recipients,
              subject: head.subject || t('approvals.banner.noSubject'),
            })}
          </p>
          <button type="button" className="mt-2 text-xs font-medium text-indigo-600 hover:underline" onClick={toggleExpand}>
            {expanded ? t('approvals.banner.collapsePreview') : t('approvals.banner.preview')}
          </button>
          {expanded ? (
            <p data-testid="approval-toast-preview" className="mt-2 line-clamp-6 whitespace-pre-line rounded-lg bg-slate-50 px-3 py-2 text-sm text-slate-600">
              {head.preview === undefined
                ? t('approvals.banner.loadingBody')
                : head.preview || t('approvals.banner.noBody')}
            </p>
          ) : null}
          <div className="mt-3 flex justify-end gap-2">
            <button type="button" className={danger} disabled={busy} onClick={() => void reject()}>
              {busy ? t('approvals.banner.rejecting') : t('approvals.banner.reject')}
            </button>
            {/* 横幅不提供批准：批准只能在审批标签读完全文后进行。 */}
            <button type="button" className={primary} onClick={() => openSecurityTab('approvals')}>
              {t('approvals.banner.review')}
            </button>
          </div>
        </div>
      ) : null}
      {notice ? (
        <p role="status" className="rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-sm text-emerald-700 shadow">
          {notice}
        </p>
      ) : null}
      {error ? (
        <p role="alert" data-testid="approval-toast-error" className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700 shadow">
          {error}
        </p>
      ) : null}
    </div>
  )
}
