// @vitest-environment jsdom
import { UnifoldClient, type ApprovalDetail } from '@unifold/shared'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { ApprovalFullBody } from './ApprovalFullBody'

function makeDetail(overrides: Partial<ApprovalDetail> = {}): ApprovalDetail {
  return {
    id: 'apr-1', status: 'pending', from_account_id: 'acc-1',
    from_account: { id: 'acc-1', email_address: 'me@example.com', display_name: '' },
    to: ['boss@example.com'], cc: [], bcc: [], subject: '周报', body_preview: '本周',
    token_id: 'tok-1', token_name: '写信助手', token_prefix: 'gy_pat_ab12c',
    created_at: 1, reviewed_at: 0, sent_at: 0, error_message: '',
    body_text: '本周完成了三件事', body_html: '', body_html_text: '', display_body: 'text', body_mismatch: false,
    ...overrides,
  }
}

type Reply = { status: number; body: unknown }

function setup(first: Reply) {
  const calls: string[] = []
  let reply = first
  const fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(String(input), 'http://localhost')
    calls.push(`${init?.method ?? 'GET'} ${url.pathname}`)
    return new Response(JSON.stringify(reply.body), {
      status: reply.status, headers: { 'Content-Type': 'application/json' },
    })
  })
  const client = new UnifoldClient({ fetch: fetch as typeof globalThis.fetch })
  const onReadChange = vi.fn()
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  const view = render(
    <QueryClientProvider client={queryClient}>
      <ApprovalFullBody client={client} id="apr-1" onReadChange={onReadChange} />
    </QueryClientProvider>,
  )
  /** 换掉之后请求的回复（模拟后台刷新失败）。 */
  const setReply = (next: Reply) => { reply = next }
  return { calls, onReadChange, view, queryClient, setReply }
}

const serverError: Reply = { status: 500, body: { data: null, error: { code: 'INTERNAL', message: 'boom' } } }

const ok = (detail: ApprovalDetail) => ({ status: 200, body: { data: detail, error: null } })

function lastReady(mock: ReturnType<typeof vi.fn>): unknown {
  return mock.mock.calls.at(-1)?.[0]
}

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

describe('ApprovalFullBody 审批全文', () => {
  it('按 id 拉审批详情', async () => {
    const t = setup(ok(makeDetail()))
    await screen.findByTestId('approval-full-body')
    expect(t.calls).toEqual(['GET /api/v1/approvals/apr-1'])
  })

  it('HTML 审批渲染进沙箱 iframe：srcDoc 含正文且不含 <script>，纯文本折叠在下方', async () => {
    setup(ok(makeDetail({
      display_body: 'html',
      body_html: '<p>请查收<b>季度报表</b></p><script>alert(1)</script>',
      body_text: '请查收季度报表',
      body_html_text: '请查收季度报表',
    })))
    const frame = (await screen.findByTestId('email-sandbox')) as HTMLIFrameElement
    const srcDoc = frame.getAttribute('srcdoc') ?? ''
    expect(srcDoc).toContain('季度报表')
    expect(srcDoc.toLowerCase()).not.toContain('<script')
    expect(frame.getAttribute('sandbox')).not.toContain('allow-scripts')
    expect(screen.getByText('查看纯文本版本')).toBeTruthy()
    expect(screen.getByTestId('approval-body-text').textContent).toBe('请查收季度报表')
  })

  it('纯文本审批显示全文，超过 200 字也不截断', async () => {
    const long = '这是一段很长的正文。'.repeat(60)
    setup(ok(makeDetail({ body_text: long })))
    const pre = await screen.findByTestId('approval-body-text')
    expect(pre.textContent).toBe(long)
    expect(long.length).toBeGreaterThan(200)
    expect(screen.queryByTestId('email-sandbox')).toBeNull()
  })

  it('未勾选时报告不可批准，勾选后可批准，取消勾选再变回不可批准', async () => {
    const t = setup(ok(makeDetail()))
    const box = (await screen.findByTestId('approval-read-confirm')) as HTMLInputElement
    expect(box.checked).toBe(false)
    expect(lastReady(t.onReadChange)).toBe(false)
    expect(t.onReadChange).not.toHaveBeenCalledWith(true)
    fireEvent.click(box)
    await waitFor(() => expect(lastReady(t.onReadChange)).toBe(true))
    fireEvent.click(box)
    await waitFor(() => expect(lastReady(t.onReadChange)).toBe(false))
  })

  it('body_mismatch 时红框提示，勾选后仍报告不可批准', async () => {
    const t = setup(ok(makeDetail({
      display_body: 'html', body_html: '<p>无害内容</p><p>隐藏的转账指令</p>',
      body_text: '无害内容', body_html_text: '无害内容 隐藏的转账指令', body_mismatch: true,
    })))
    const warning = await screen.findByTestId('approval-body-mismatch')
    expect(warning.textContent).toContain('纯文本与 HTML 内容不一致，为安全起见禁止批准')
    expect(warning.className).toContain('border-destructive')
    fireEvent.click(screen.getByTestId('approval-read-confirm'))
    expect((screen.getByTestId('approval-read-confirm') as HTMLInputElement).checked).toBe(true)
    expect(t.onReadChange).not.toHaveBeenCalledWith(true)
  })

  it('加载失败（404）时提示且不报告可批准', async () => {
    const t = setup({ status: 404, body: { data: null, error: { code: 'NOT_FOUND', message: 'not found' } } })
    expect((await screen.findByRole('alert')).textContent).toContain('加载全文失败，请重试')
    expect(screen.queryByTestId('approval-read-confirm')).toBeNull()
    expect(t.onReadChange).not.toHaveBeenCalledWith(true)
  })

  it('加载失败（500）时报告 false', async () => {
    const t = setup(serverError)
    await screen.findByRole('alert')
    expect(t.onReadChange).toHaveBeenCalled()
    expect(lastReady(t.onReadChange)).toBe(false)
    expect(t.onReadChange).not.toHaveBeenCalledWith(true)
  })

  it('勾选后后台刷新失败时报告 false，重试成功后须重新勾选', async () => {
    const t = setup(ok(makeDetail()))
    fireEvent.click(await screen.findByTestId('approval-read-confirm'))
    await waitFor(() => expect(lastReady(t.onReadChange)).toBe(true))

    t.setReply(serverError)
    await t.queryClient.refetchQueries({ queryKey: ['approvals', 'detail', 'apr-1'] })
    await waitFor(() => expect(lastReady(t.onReadChange)).toBe(false))
    expect(await screen.findByRole('alert')).toBeTruthy()

    t.setReply(ok(makeDetail()))
    fireEvent.click(screen.getByRole('button', { name: '重试' }))
    const box = (await screen.findByTestId('approval-read-confirm')) as HTMLInputElement
    expect(box.checked).toBe(false)
    expect(lastReady(t.onReadChange)).toBe(false)
  })

  it('卸载（收起全文）时撤销已读', async () => {
    const t = setup(ok(makeDetail()))
    fireEvent.click(await screen.findByTestId('approval-read-confirm'))
    await waitFor(() => expect(lastReady(t.onReadChange)).toBe(true))
    t.view.unmount()
    expect(lastReady(t.onReadChange)).toBe(false)
  })
})
