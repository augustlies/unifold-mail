import { UnifoldApiError, type UnifoldClient } from '@unifold/shared'
import { useQuery } from '@tanstack/react-query'
import { useEffect, useState } from 'react'
import { EmailSandboxFrame } from './EmailSandboxFrame'

export interface ApprovalFullBodyProps {
  client: UnifoldClient
  /** 审批单 id。 */
  id: string
  /** 「已读完全文且内容一致」时为 true；未勾选、加载中、出错或内容不一致时为 false。 */
  onReadChange: (ready: boolean) => void
}

/** 审批详情缓存键；与列表键共用 `['approvals']` 前缀。 */
function approvalDetailKey(id: string) {
  return ['approvals', 'detail', id] as const
}

function describeLoadError(error: unknown): string {
  if (error instanceof UnifoldApiError) {
    if (error.status === 404) return '该审批单不存在或已被删除。'
    if (error.status === 401) return '登录状态已过期，请重新登录。'
    return error.message
  }
  return '网络异常，请稍后重试。'
}

/**
 * 审批单的完整正文：HTML 信经与读信相同的 DOMPurify + 沙箱 iframe 渲染，纯文本信不截断展示。
 * 审阅者勾选「我已阅读将要发出的全文」后才通知父组件可批准；纯文本与 HTML 不一致时始终禁批。
 */
export function ApprovalFullBody({ client, id, onReadChange }: ApprovalFullBodyProps) {
  const [checked, setChecked] = useState(false)
  const detail = useQuery({
    queryKey: approvalDetailKey(id),
    queryFn: () => client.getApproval(id),
    staleTime: 10_000,
  })
  const data = detail.data
  const mismatch = data?.body_mismatch ?? false
  // 首次加载失败或后台刷新失败（data 仍在但 isError 为真）都不算可批准。
  const ready = checked && data !== undefined && !mismatch && !detail.isError

  // 出错后撤销勾选：重试成功也要重新确认已读。
  useEffect(() => {
    if (detail.isError) setChecked(false)
  }, [detail.isError])

  useEffect(() => {
    onReadChange(ready)
  }, [ready, onReadChange])

  // 卸载（收起全文）时撤销「已读」，再次批准必须重新展开阅读。
  useEffect(() => () => onReadChange(false), [onReadChange])

  if (detail.isLoading) {
    return <p className="text-sm text-slate-500">正在加载完整正文…</p>
  }
  if (detail.isError || !data) {
    return (
      <div role="alert" className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">
        <p>{describeLoadError(detail.error)}</p>
        <button
          type="button"
          className="mt-2 rounded-md border border-red-200 bg-white px-2 py-0.5 text-xs font-medium text-red-700 hover:bg-red-100"
          onClick={() => void detail.refetch()}
        >
          重试
        </button>
      </div>
    )
  }

  return (
    <div data-testid="approval-full-body" className="space-y-3">
      {mismatch ? (
        <p
          role="alert"
          data-testid="approval-body-mismatch"
          className="rounded-lg border-2 border-red-500 bg-red-50 px-3 py-2 text-sm font-medium text-red-700"
        >
          纯文本与 HTML 内容不一致，已禁止批准
        </p>
      ) : null}
      {data.display_body === 'html' ? (
        <>
          <EmailSandboxFrame html={data.body_html} title="将要发出的邮件正文" />
          <details className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-sm text-slate-600">
            <summary className="cursor-pointer text-xs font-medium text-slate-500">查看纯文本版本</summary>
            <pre data-testid="approval-body-text" className="mt-2 whitespace-pre-wrap break-words font-sans">
              {data.body_text || '（无纯文本正文）'}
            </pre>
          </details>
        </>
      ) : (
        <pre
          data-testid="approval-body-text"
          className="max-h-[32rem] overflow-auto whitespace-pre-wrap break-words rounded-lg bg-slate-50 px-3 py-2 font-sans text-sm text-slate-700"
        >
          {data.body_text || '（无正文）'}
        </pre>
      )}
      <label className="flex items-center gap-2 text-sm text-slate-700">
        <input
          type="checkbox"
          data-testid="approval-read-confirm"
          checked={checked}
          onChange={(event) => setChecked(event.target.checked)}
          className="h-4 w-4 rounded border-slate-300 text-indigo-600"
        />
        我已阅读将要发出的全文
      </label>
    </div>
  )
}
