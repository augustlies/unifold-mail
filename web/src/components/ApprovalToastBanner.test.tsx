// @vitest-environment jsdom
import { UnifoldClient, type ApprovalListItem, type ParsedEvent } from '@unifold/shared'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { ApprovalToastBanner } from './ApprovalToastBanner'

type Reply = { status: number; body: unknown }

const ok = (data: unknown): Reply => ({ status: 200, body: { data, error: null } })
const fail = (status: number, code: string): Reply => ({
  status, body: { data: null, error: { code, message: code } },
})

const PENDING = 'GET /api/v1/approvals?status=pending&limit=200'

function listItem(overrides: Partial<ApprovalListItem> = {}): ApprovalListItem {
  return {
    id: 'apr-1', status: 'pending', from_account_id: 'acc-1',
    from_account: { id: 'acc-1', email_address: 'me@example.com', display_name: '' },
    to: ['boss@example.com'], cc: [], bcc: [], subject: '周报', body_preview: '本周完成了三件事\n下周计划',
    token_id: 'tok-1', token_name: '写信助手', token_prefix: 'gy_pat_ab12c',
    created_at: 1, reviewed_at: 0, sent_at: 0, error_message: '',
    ...overrides,
  }
}

function pendingEvent(id: string, subject = '周报', to = ['boss@example.com']): ParsedEvent {
  return {
    type: 'approval.pending',
    data: {
      type: 'approval.pending', at: '2026-11-10T08:00:00Z', account_id: 'acc-1',
      data: {
        approval_id: id, token_id: 'tok-1', from_account_id: 'acc-1',
        from_address: 'me@example.com', to, cc: [], subject,
      },
    },
  }
}

/** 按「方法 路径」排队回复；队里只剩一个时重复使用。 */
function setup(routes: Record<string, Reply[]>) {
  const calls: string[] = []
  const fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(String(input), 'http://localhost')
    const key = `${init?.method ?? 'GET'} ${url.pathname}${url.search}`
    calls.push(key)
    const queue = routes[key]
    if (!queue || queue.length === 0) throw new Error(`unexpected request ${key}`)
    const reply = (queue.length > 1 ? queue.shift() : queue[0]) as Reply
    return new Response(JSON.stringify(reply.body), {
      status: reply.status, headers: { 'Content-Type': 'application/json' },
    })
  })
  const client = new UnifoldClient({ fetch: fetch as typeof globalThis.fetch })
  const close = vi.fn()
  let emit: (event: ParsedEvent) => void = () => undefined
  let open: () => void = () => undefined
  const subscribe = vi.spyOn(client, 'subscribeEvents').mockImplementation((onEvent, options) => {
    emit = onEvent
    open = () => options?.onOpen?.()
    return { close, active: true }
  })
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  const view = render(
    <QueryClientProvider client={queryClient}>
      <ApprovalToastBanner client={client} />
    </QueryClientProvider>,
  )
  return {
    calls, close, subscribe, view,
    emit: (event: ParsedEvent) => act(() => emit(event)),
    open: async () => { await act(async () => { open() }) },
  }
}

afterEach(() => {
  cleanup()
  vi.useRealTimers()
})

function confirmReject() {
  fireEvent.click(screen.getByRole('button', { name: '驳回' }))
  const dialog = screen.getByRole('alertdialog')
  const buttons = dialog.querySelectorAll('button')
  const confirm = Array.from(buttons).find((b) => b.textContent?.trim() === '驳回')
  if (!confirm) throw new Error('confirm reject button not found')
  fireEvent.click(confirm)
}

describe('ApprovalToastBanner', () => {
  it('复用 client.subscribeEvents，收到 approval.pending 后弹出含实际发件邮箱/收件人/主题的横幅', () => {
    const t = setup({})
    expect(t.subscribe).toHaveBeenCalledTimes(1)
    expect(screen.queryByTestId('approval-toast')).toBeNull()
    t.emit(pendingEvent('apr-1', '季度预算', ['cfo@example.com', 'ceo@example.com']))
    expect(screen.getByTestId('approval-toast').textContent).toContain(
      'AI 助手请求使用 me@example.com 向 cfo@example.com、ceo@example.com 发送邮件：《季度预算》',
    )
  })

  it('展开预览正文时从 pending 列表补拉摘要', async () => {
    const t = setup({ [PENDING]: [ok({ approvals: [listItem()] })] })
    t.emit(pendingEvent('apr-1'))
    fireEvent.click(screen.getByRole('button', { name: '预览正文' }))
    await waitFor(() =>
      expect(screen.getByTestId('approval-toast-preview').textContent).toBe('本周完成了三件事\n下周计划'),
    )
    expect(t.calls).toContain(PENDING)
    fireEvent.click(screen.getByRole('button', { name: '收起正文' }))
    expect(screen.queryByTestId('approval-toast-preview')).toBeNull()
  })

  it('横幅不提供直接批准：点击「查看并审批」调用 openApprovalsView 并立即移除横幅，不调用 approve 接口', () => {
    window.history.replaceState(null, '', '/')
    const approve = vi.spyOn(UnifoldClient.prototype, 'approveApproval')
    const t = setup({})
    const onView = vi.fn()
    window.addEventListener('unifold:view', onView)
    t.emit(pendingEvent('apr-1'))
    expect(screen.queryByRole('button', { name: /批准发送/ })).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: '查看并审批' }))
    const params = new URLSearchParams(window.location.search)
    expect(params.get('view')).toBe('approvals')
    expect(params.get('approval')).toBe('apr-1')
    expect(onView).toHaveBeenCalledTimes(1)
    expect(screen.queryByTestId('approval-toast')).toBeNull()
    expect(approve).not.toHaveBeenCalled()
    expect(t.calls).toEqual([])
    window.removeEventListener('unifold:view', onView)
    approve.mockRestore()
  })

  it('点击「驳回」需二次确认，确认后 200ms 淡出并移除横幅', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    const t = setup({ 'POST /api/v1/approvals/apr-1/reject': [ok(listItem({ status: 'rejected' }))] })
    t.emit(pendingEvent('apr-1'))
    confirmReject()
    await waitFor(() => expect(screen.getByTestId('approval-toast').className).toContain('opacity-0'))
    expect(screen.getByTestId('approval-toast')).toBeTruthy()
    await act(async () => { vi.advanceTimersByTime(200) })
    expect(screen.queryByTestId('approval-toast')).toBeNull()
    expect(t.calls).toEqual(['POST /api/v1/approvals/apr-1/reject'])
    expect(screen.getByRole('status').textContent).toContain('已驳回')
  })

  it('处理中禁用按钮；409 已被处理时移除，其它失败保留横幅并提示', async () => {
    const t = setup({
      'POST /api/v1/approvals/apr-1/reject': [fail(500, 'ERR_INTERNAL')],
      'POST /api/v1/approvals/apr-2/reject': [fail(409, 'ERR_APPROVAL_ALREADY_DECIDED')],
    })
    t.emit(pendingEvent('apr-1'))
    t.emit(pendingEvent('apr-2', '第二封'))
    confirmReject()
    expect((screen.getByRole('button', { name: '正在驳回…' }) as HTMLButtonElement).disabled).toBe(true)
    expect((screen.getByRole('button', { name: '查看并审批' }) as HTMLButtonElement).disabled).toBe(true)
    await waitFor(() => expect(screen.getByTestId('approval-toast-error').textContent).toContain('操作失败'))
    expect(screen.getByTestId('approval-toast').textContent).toContain('《周报》')
    // 第一封失败仍在队首；SSE 通知它已在审批页批准后移出，轮到第二封。
    t.emit({
      type: 'approval.approved',
      data: { type: 'approval.approved', at: '2026-11-10T08:01:00Z', data: { approval_id: 'apr-1' } },
    })
    expect(screen.getByTestId('approval-toast').textContent).toContain('《第二封》')
    confirmReject()
    await waitFor(() => expect(screen.queryByTestId('approval-toast')).toBeNull())
    expect(screen.getByRole('status').textContent).toContain('已在别处处理')
  })

  it('同一 approval_id 重复事件不重复弹卡，多请求堆叠显示未处理条数', async () => {
    const t = setup({ 'POST /api/v1/approvals/apr-1/reject': [ok(listItem({ status: 'rejected' }))] })
    t.emit(pendingEvent('apr-1'))
    t.emit(pendingEvent('apr-1'))
    expect(screen.getAllByTestId('approval-toast')).toHaveLength(1)
    expect(screen.queryByTestId('approval-toast-count')).toBeNull()
    t.emit(pendingEvent('apr-2', '第二封'))
    t.emit(pendingEvent('apr-3', '第三封'))
    expect(screen.getByTestId('approval-toast-count').textContent).toBe('共 3 条待确认')
    confirmReject()
    await waitFor(() => expect(screen.getByTestId('approval-toast-count').textContent).toBe('共 2 条待确认'))
    expect(screen.getByTestId('approval-toast').textContent).toContain('《第二封》')
    // 已处理的 apr-1 再次到达也不会复活。
    t.emit(pendingEvent('apr-1'))
    expect(screen.getByTestId('approval-toast-count').textContent).toBe('共 2 条待确认')
  })

  it('（重）连上后补拉 pending 列表补齐错过的横幅，且与已有横幅去重', async () => {
    const t = setup({
      [PENDING]: [ok({
        approvals: [listItem({ id: 'apr-9', subject: '断线期间的请求' }), listItem({ id: 'apr-1' })],
      })],
    })
    t.emit(pendingEvent('apr-1'))
    await t.open()
    await waitFor(() => expect(screen.getByTestId('approval-toast-count').textContent).toBe('共 2 条待确认'))
    expect(screen.getByTestId('approval-toast').textContent).toContain('《断线期间的请求》')
    await t.open()
    await waitFor(() => expect(t.calls.filter((c) => c === PENDING)).toHaveLength(2))
    expect(screen.getByTestId('approval-toast-count').textContent).toBe('共 2 条待确认')
  })

  it('补拉失败不打扰用户', async () => {
    const t = setup({ [PENDING]: [fail(500, 'ERR_INTERNAL')] })
    await t.open()
    await waitFor(() => expect(t.calls).toContain(PENDING))
    expect(t.view.container.innerHTML).toBe('')
  })

  it('卸载时关闭 SSE 订阅并清理提示定时器', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    const clearSpy = vi.spyOn(globalThis, 'clearTimeout')
    const t = setup({ 'POST /api/v1/approvals/apr-1/reject': [ok(listItem({ status: 'rejected' }))] })
    t.emit(pendingEvent('apr-1'))
    confirmReject()
    await waitFor(() => expect(screen.getByRole('status')).toBeTruthy())
    clearSpy.mockClear()
    t.view.unmount()
    expect(t.close).toHaveBeenCalledTimes(1)
    expect(clearSpy).toHaveBeenCalled()
    clearSpy.mockRestore()
  })

  it('提示在停留时长后自动消失', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    const t = setup({ 'POST /api/v1/approvals/apr-1/reject': [ok(listItem({ status: 'rejected' }))] })
    t.emit(pendingEvent('apr-1'))
    confirmReject()
    await waitFor(() => expect(screen.getByRole('status')).toBeTruthy())
    await act(async () => { vi.advanceTimersByTime(5000) })
    expect(t.view.container.innerHTML).toBe('')
  })

  it('两条待审批时按 created_at 先显示较早那条，且 hidden 为 true 时不弹出', async () => {
    const t = setup({
      [PENDING]: [ok({
        approvals: [
          listItem({ id: 'apr-new', subject: '较晚的请求', created_at: 2000 }),
          listItem({ id: 'apr-old', subject: '较早的请求', created_at: 1000 }),
        ],
      })],
    })
    await t.open()
    const toast = await screen.findByTestId('approval-toast')
    expect(toast.textContent).toContain('较早的请求')
    expect(screen.getByTestId('approval-toast-count').textContent).toBe('共 2 条待确认')

    t.view.unmount()
    const hiddenView = render(
      <QueryClientProvider client={new QueryClient()}>
        <ApprovalToastBanner client={new UnifoldClient({ baseUrl: '' })} hidden />
      </QueryClientProvider>,
    )
    expect(hiddenView.container.innerHTML).toBe('')
  })
})
