import { UnifoldApiError, type UnifoldClient } from '@unifold/shared'
import { useQuery } from '@tanstack/react-query'
import { useEffect, useRef, useState } from 'react'
import { t } from '../appI18n'
import { EmailSandboxFrame } from './EmailSandboxFrame'
import { Alert, AlertDescription } from './ui/alert'
import { Button } from './ui/button'
import { Skeleton } from './ui/skeleton'

export interface ApprovalFullBodyProps {
  client: UnifoldClient
  /** 审批单 id。 */
  id: string
  /** 「已读完全文且内容一致」时为 true；未勾选、加载中、出错或内容不一致时为 false。 */
  onReadChange: (ready: boolean) => void
  /** 每次递增都把「我已阅读」勾选框滚动到视野内并聚焦（父组件未读完就点批准时用）；0 表示不请求。 */
  focusRequest?: number
  /** 详情接口回报 body_mismatch 变化时通知父组件（为 true 时父组件应禁用「批准」）。 */
  onMismatchChange?: (mismatch: boolean) => void
}

/** 审批详情缓存键；与列表键共用 `['approvals']` 前缀。 */
function approvalDetailKey(id: string) {
  return ['approvals', 'detail', id] as const
}

function describeLoadError(error: unknown): string {
  if (error instanceof UnifoldApiError) {
    if (error.status === 401) return t('errors.invalidCredentials')
    return t('approvals.card.loadFailed')
  }
  return t('errors.network')
}

/**
 * 审批单的完整正文：HTML 信经与读信相同的 DOMPurify + 沙箱 iframe 渲染，纯文本信不截断展示。
 * 「我已阅读将要发出的全文」勾选框放在正文上方（整行可点、高 ≥ 40px）；勾选后才通知父组件可批准，
 * 纯文本与 HTML 不一致时始终禁批。
 */
export function ApprovalFullBody({ client, id, onReadChange, focusRequest = 0, onMismatchChange }: ApprovalFullBodyProps) {
  const [checked, setChecked] = useState(false)
  const boxRef = useRef<HTMLInputElement>(null)
  const detail = useQuery({
    queryKey: approvalDetailKey(id),
    queryFn: () => client.getApproval(id),
    staleTime: 10_000,
  })
  const data = detail.data
  const mismatch = data?.body_mismatch ?? false
  // 首次加载失败或后台刷新失败（data 仍在但 isError 为真）都不算可批准。
  const ready = checked && data !== undefined && !mismatch && !detail.isError
  const showBody = data !== undefined && !detail.isError

  // 出错后撤销勾选：重试成功也要重新确认已读。
  useEffect(() => {
    if (detail.isError) setChecked(false)
  }, [detail.isError])

  useEffect(() => {
    onReadChange(ready)
  }, [ready, onReadChange])

  useEffect(() => {
    onMismatchChange?.(mismatch)
  }, [mismatch, onMismatchChange])

  // 卸载（收起全文）时撤销「已读」，再次批准必须重新展开阅读。
  useEffect(() => () => onReadChange(false), [onReadChange])

  // 父组件请求聚焦：正文加载完、勾选框渲染出来后再滚动与聚焦。
  useEffect(() => {
    const box = boxRef.current
    if (focusRequest <= 0 || !showBody || !box) return
    const reduce = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false
    box.scrollIntoView?.({ block: 'center', behavior: reduce ? 'auto' : 'smooth' })
    box.focus({ preventScroll: true })
  }, [focusRequest, showBody])

  if (detail.isLoading) {
    return (
      <div data-testid="approval-full-body-loading" aria-busy="true" className="space-y-2">
        <span className="sr-only">{t('approvals.banner.loadingBody')}</span>
        <Skeleton className="h-4 w-3/4" />
        <Skeleton className="h-4 w-full" />
        <Skeleton className="h-40 w-full" />
      </div>
    )
  }
  if (detail.isError || !data) {
    return (
      <Alert variant="destructive">
        <AlertDescription>
          <p>{describeLoadError(detail.error)}</p>
          <Button type="button" variant="outline" size="sm" className="mt-2" onClick={() => void detail.refetch()}>
            {t('approvals.card.retry')}
          </Button>
        </AlertDescription>
      </Alert>
    )
  }

  return (
    <div data-testid="approval-full-body" className="w-full space-y-3 rounded-md bg-porcelain-reading p-3">
      <label
        className={`flex min-h-10 w-full cursor-pointer items-center gap-3 rounded-md px-3 py-2 text-sm font-medium text-foreground transition-colors duration-150 motion-reduce:transition-none ${
          checked ? 'bg-accent-soft [box-shadow:inset_0_0_0_1px_hsl(var(--accent)/0.35)]' : 'bg-warning-soft/70 shadow-porcelain-btn hover:bg-warning-soft'
        }`}
      >
        <input
          ref={boxRef}
          type="checkbox"
          data-testid="approval-read-confirm"
          checked={checked}
          onChange={(event) => setChecked(event.target.checked)}
          className="h-5 w-5 shrink-0 cursor-pointer rounded-sm border-input accent-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2"
        />
        {t('approvals.card.readConfirm')}
      </label>
      {mismatch ? (
        <Alert
          variant="destructive"
          data-testid="approval-body-mismatch"
          className="border-destructive bg-destructive-soft font-medium"
        >
          <AlertDescription>{t('approvals.card.mismatchReason')}</AlertDescription>
        </Alert>
      ) : null}
      {/* HTML 正文只经 EmailSandboxFrame（DOMPurify + 无脚本无同源沙箱 iframe）渲染，不另开渲染路径。 */}
      {data.display_body === 'html' ? (
        <>
          <div className="w-full rounded-md bg-porcelain-reading p-1">
            <EmailSandboxFrame html={data.body_html} title={t('approvals.card.bodyFrameTitle')} />
          </div>
          <details className="rounded-md bg-muted/60 px-3 py-2 text-sm text-muted-foreground">
            <summary className="cursor-pointer text-xs font-medium">{t('approvals.card.plainTextVersion')}</summary>
            <pre data-testid="approval-body-text" className="mt-2 whitespace-pre-wrap break-words font-mono text-[13px] text-foreground">
              {data.body_text || t('approvals.card.noBody')}
            </pre>
          </details>
        </>
      ) : (
        <pre
          data-testid="approval-body-text"
          className="max-h-[32rem] w-full overflow-auto whitespace-pre-wrap break-words rounded-md border border-border/60 bg-porcelain-reading px-3 py-2 font-mono text-[13px] text-foreground"
        >
          {data.body_text || t('approvals.card.noBody')}
        </pre>
      )}
    </div>
  )
}
