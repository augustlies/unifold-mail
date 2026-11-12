// @vitest-environment jsdom
import { UnifoldClient, type ApprovalListItem } from '@unifold/shared'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { ApprovalsPage } from './ApprovalsPage'

const NOW = Date.UTC(2026, 10, 10, 8, 0, 0)

function makeApproval(overrides: Partial<ApprovalListItem> = {}): ApprovalListItem {
  return {
    id: 'apr-1',
    status: 'pending',
    from_account_id: 'acc-1',
    from_account: { id: 'acc-1', email_address: 'me@example.com', display_name: '' },
    to: ['boss@example.com'],
    cc: [],
    bcc: [],
    subject: '周报',
    body_preview: '本周完成了三件事',
    token_id: 'tok-1',
    token_name: '写信助手',
    token_prefix: 'gy_pat_ab12c',
    created_at: NOW,
    reviewed_at: 0,
    sent_at: 0,
    error_message: '',
    ...overrides,
  }
}

type Reply = { status: number; body: unknown }

function ok(data: unknown): Reply {
  return { status: 200, body: { data, error: null } }
}

function fail(status: number, code: string): Reply {
  return { status, body: { data: null, error: { code, message: code } } }
}

/** 按「方法 路径」排队回复；列表请求取队首，队里只剩一个时重复使用。 */
function fakeServer(routes: Record<string, Reply[]>) {
  const calls: string[] = []
  const fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(String(input), 'http://localhost')
    const key = `${init?.method ?? 'GET'} ${url.pathname}${url.search}`
    calls.push(key)
    const queue = routes[key]
    if (!queue || queue.length === 0) throw new Error(`unexpected request ${key}`)
    const reply = (queue.length > 1 ? queue.shift() : queue[0]) as Reply
    return new Response(JSON.stringify(reply.body), {
      status: reply.status,
      headers: { 'Content-Type': 'application/json' },
    })
  })
  return { fetch, calls, client: new UnifoldClient({ fetch: fetch as typeof globalThis.fetch }) }
}

const LIST = 'GET /api/v1/approvals?status=pending&limit=20'
const APPROVE = 'POST /api/v1/approvals/apr-1/approve'
const REJECT = 'POST /api/v1/approvals/apr-1/reject'
const DETAIL = 'GET /api/v1/approvals/apr-1'

function detail(overrides: Record<string, unknown> = {}) {
  return {
    ...makeApproval(), body_text: '本周完成了三件事', body_html: '', body_html_text: '',
    display_body: 'text', body_mismatch: false, ...overrides,
  }
}

/** 展开全文并勾选「我已阅读」，之后该项的「批准」才可点。 */
async function readFullBody(card: HTMLElement) {
  fireEvent.click(within(card).getByRole('button', { name: '查看全文' }))
  fireEvent.click(await within(card).findByTestId('approval-read-confirm'))
  await waitFor(() => expect(
    (within(card).getByRole('button', { name: '批准' }) as HTMLButtonElement).disabled,
  ).toBe(false))
}

/** 点卡片「驳回」后在二次确认框里点「驳回」。 */
async function confirmReject(card: HTMLElement) {
  fireEvent.click(within(card).getByRole('button', { name: '驳回' }))
  fireEvent.click(within(await screen.findByRole('alertdialog')).getByRole('button', { name: '驳回' }))
}

function renderPage(client: UnifoldClient) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  })
  render(
    <QueryClientProvider client={queryClient}>
      <ApprovalsPage client={client} />
    </QueryClientProvider>,
  )
}

function cards(): HTMLElement[] {
  return screen.queryAllByTestId('approval-card')
}

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

describe('ApprovalsPage 待确认队列', () => {
  it('渲染发件邮箱、收件人、主题、正文摘要、令牌前缀掩码与提交时间', async () => {
    const server = fakeServer({
      [LIST]: [ok({ approvals: [makeApproval({ cc: ['cc@example.com'] })] })],
    })
    renderPage(server.client)

    const card = (await screen.findByTestId('approval-card')) as HTMLElement
    expect(within(card).getByText('me@example.com')).toBeTruthy()
    expect(within(card).getByText('boss@example.com、cc@example.com')).toBeTruthy()
    expect(within(card).getByText('周报')).toBeTruthy()
    expect(within(card).getByText('本周完成了三件事')).toBeTruthy()
    expect(within(card).getByText('gy_pat_ab12c…')).toBeTruthy()
    expect(within(card).getByText(/写信助手/)).toBeTruthy()
    expect(within(card).getByText(new Date(NOW).toLocaleString('zh-CN', { hour12: false }))).toBeTruthy()
    expect(server.calls).toEqual([LIST])
  })

  it('没有待确认请求时显示空态', async () => {
    const server = fakeServer({ [LIST]: [ok({ approvals: [] })] })
    renderPage(server.client)

    expect(await screen.findByText('没有待确认的发信请求')).toBeTruthy()
    expect(cards()).toHaveLength(0)
  })

  it('点击「批准」调用 approve 接口，成功后刷新列表移除该项并提示', async () => {
    const server = fakeServer({
      [LIST]: [ok({ approvals: [makeApproval()] }), ok({ approvals: [] })],
      [DETAIL]: [ok(detail())],
      [APPROVE]: [ok(makeApproval({ status: 'approved_sent', sent_at: NOW }))],
    })
    renderPage(server.client)

    const card = (await screen.findByTestId('approval-card')) as HTMLElement
    expect((within(card).getByRole('button', { name: '批准' }) as HTMLButtonElement).disabled).toBe(false)
    await readFullBody(card)
    fireEvent.click(within(card).getByRole('button', { name: '批准' }))

    expect(await screen.findByText('已批准，正在后台发送，结果会自动更新。')).toBeTruthy()
    await waitFor(() => expect(cards()).toHaveLength(0))
    expect(server.calls).toEqual([LIST, DETAIL, APPROVE, LIST])
  })

  it('点击「驳回」调用 reject 接口，成功后刷新列表移除该项并提示', async () => {
    const server = fakeServer({
      [LIST]: [ok({ approvals: [makeApproval()] }), ok({ approvals: [] })],
      [REJECT]: [ok(makeApproval({ status: 'rejected', reviewed_at: NOW }))],
    })
    renderPage(server.client)

    const card = (await screen.findByTestId('approval-card')) as HTMLElement
    await confirmReject(card)

    expect(await screen.findByText('已驳回。')).toBeTruthy()
    await waitFor(() => expect(cards()).toHaveLength(0))
    expect(server.calls).toEqual([LIST, REJECT, LIST])
  })

  it('409 已被处理时提示并重新拉取列表', async () => {
    const server = fakeServer({
      [LIST]: [ok({ approvals: [makeApproval()] }), ok({ approvals: [] })],
      [DETAIL]: [ok(detail())],
      [APPROVE]: [fail(409, 'ERR_APPROVAL_ALREADY_DECIDED')],
    })
    renderPage(server.client)

    const card = (await screen.findByTestId('approval-card')) as HTMLElement
    await readFullBody(card)
    fireEvent.click(within(card).getByRole('button', { name: '批准' }))

    expect((await screen.findByRole('alert')).textContent).toContain('该审批单已被处理')
    await waitFor(() => expect(cards()).toHaveLength(0))
    expect(server.calls).toEqual([LIST, DETAIL, APPROVE, LIST])
  })

  it('后端 409 ERR_APPROVAL_BODY_MISMATCH 时提示内容不一致且不刷新列表', async () => {
    const server = fakeServer({
      [LIST]: [ok({ approvals: [makeApproval()] })],
      [DETAIL]: [ok(detail())],
      [APPROVE]: [fail(409, 'ERR_APPROVAL_BODY_MISMATCH')],
    })
    renderPage(server.client)

    const card = (await screen.findByTestId('approval-card')) as HTMLElement
    await readFullBody(card)
    fireEvent.click(within(card).getByRole('button', { name: '批准' }))

    expect((await screen.findByRole('alert')).textContent).toContain('纯文本与 HTML 内容不一致')
    // 请求结束（驳回解锁）后批准仍禁用，且该项标记为内容不一致。
    await waitFor(() => expect(
      (within(card).getByRole('button', { name: '驳回' }) as HTMLButtonElement).disabled,
    ).toBe(false))
    expect((within(card).getByRole('button', { name: '批准' }) as HTMLButtonElement).disabled).toBe(true)
    expect(within(card).getByTestId('approval-card-mismatch').textContent).toContain('内容不一致')
    fireEvent.click(within(card).getByRole('button', { name: '批准' }))
    expect(server.calls).toEqual([LIST, DETAIL, APPROVE])
  })

  it('body_mismatch 为真时展开并勾选后「批准」仍禁用', async () => {
    const server = fakeServer({
      [LIST]: [ok({ approvals: [makeApproval()] })],
      [DETAIL]: [ok(detail({ body_mismatch: true }))],
    })
    renderPage(server.client)

    const card = (await screen.findByTestId('approval-card')) as HTMLElement
    fireEvent.click(within(card).getByRole('button', { name: '查看全文' }))
    expect(await within(card).findByTestId('approval-body-mismatch')).toBeTruthy()
    const box = within(card).getByTestId('approval-read-confirm') as HTMLInputElement
    fireEvent.click(box)
    expect(box.checked).toBe(true)
    const approve = within(card).getByRole('button', { name: '批准' }) as HTMLButtonElement
    await waitFor(() => expect(approve.disabled).toBe(true))
    fireEvent.click(approve)
    expect(server.calls).toEqual([LIST, DETAIL])
  })

  it('收起全文后撤销已读：摘要恢复显示，再点「批准」只重新展开全文不发请求', async () => {
    const server = fakeServer({ [LIST]: [ok({ approvals: [makeApproval()] })], [DETAIL]: [ok(detail())] })
    renderPage(server.client)

    const card = (await screen.findByTestId('approval-card')) as HTMLElement
    await readFullBody(card)
    fireEvent.click(within(card).getByRole('button', { name: '收起全文' }))
    expect(within(card).getByText('本周完成了三件事')).toBeTruthy()
    fireEvent.click(within(card).getByRole('button', { name: '批准' }))
    expect(await within(card).findByTestId('approval-read-confirm')).toBeTruthy()
    expect(server.calls).toEqual([LIST, DETAIL])
  })

  it('403 ERR_AGENT_FORBIDDEN_APPROVAL 时提示重新登录且不刷新列表', async () => {
    const server = fakeServer({
      [LIST]: [ok({ approvals: [makeApproval()] })],
      [REJECT]: [fail(403, 'ERR_AGENT_FORBIDDEN_APPROVAL')],
    })
    renderPage(server.client)

    const card = (await screen.findByTestId('approval-card')) as HTMLElement
    await confirmReject(card)

    expect((await screen.findByRole('alert')).textContent).toContain('请重新登录')
    expect(cards()).toHaveLength(1)
    expect(server.calls).toEqual([LIST, REJECT])
  })

  it('批准进行中禁用所有按钮，重复点击不会再次提交', async () => {
    let release: (() => void) | undefined
    const server = fakeServer({
      [LIST]: [
        ok({ approvals: [makeApproval(), makeApproval({ id: 'apr-2', subject: '另一封' })] }),
        ok({ approvals: [makeApproval({ id: 'apr-2', subject: '另一封' })] }),
      ],
      [DETAIL]: [ok(detail())],
      [APPROVE]: [ok(makeApproval({ status: 'approved_sent' }))],
    })
    const original = server.fetch.getMockImplementation()!
    server.fetch.mockImplementation(async (input, init) => {
      if (String(input).endsWith('/approve')) await new Promise<void>((resolve) => { release = resolve })
      return original(input, init)
    })
    renderPage(server.client)

    await waitFor(() => expect(cards()).toHaveLength(2))
    const [first, second] = cards() as [HTMLElement, HTMLElement]
    await readFullBody(first)
    fireEvent.click(within(first).getByRole('button', { name: '批准' }))

    const busy = (await within(first).findByRole('button', { name: '正在批准…' })) as HTMLButtonElement
    expect(busy.disabled).toBe(true)
    expect((within(first).getByRole('button', { name: '驳回' }) as HTMLButtonElement).disabled).toBe(true)
    const otherApprove = within(second).getByRole('button', { name: '批准' }) as HTMLButtonElement
    expect(otherApprove.disabled).toBe(true)
    fireEvent.click(busy)
    fireEvent.click(otherApprove)

    release?.()
    expect(await screen.findByText('已批准，正在后台发送，结果会自动更新。')).toBeTruthy()
    await waitFor(() => expect(cards()).toHaveLength(1))
    expect(server.calls.filter((c) => c.startsWith('POST'))).toEqual([APPROVE])
  })

  it('带 ?approval=a2 渲染时高亮 a2 卡片、调用 scrollIntoView 并清理 URL 参数', async () => {
    window.history.replaceState(null, '', '/?view=approvals&approval=a2')
    const scrollIntoView = vi.fn()
    Element.prototype.scrollIntoView = scrollIntoView
    const server = fakeServer({
      [LIST]: [ok({ approvals: [makeApproval({ id: 'a1' }), makeApproval({ id: 'a2', subject: '目标邮件' })] })],
    })
    renderPage(server.client)

    const target = await screen.findByText('目标邮件')
    const li = target.closest('li') as HTMLElement
    await waitFor(() => expect(li.getAttribute('data-highlighted')).toBe('true'))
    expect(scrollIntoView).toHaveBeenCalledWith({ block: 'center' })
    expect(new URLSearchParams(window.location.search).has('approval')).toBe(false)
  })

  it('切换筛选后大标题随筛选变化，且空状态无重复的「全部」按钮', async () => {
    const server = fakeServer({
      [LIST]: [ok({ approvals: [] }), ok({ approvals: [] })],
    })
    renderPage(server.client)

    expect(screen.getByRole('heading', { name: '待确认' })).toBeTruthy()
    const empty = await screen.findByTestId('approvals-empty')
    expect(within(empty).queryByRole('button', { name: '全部' })).toBeNull()

    fireEvent.click(screen.getByRole('tab', { name: '已驳回' }))
    expect(screen.getByRole('heading', { name: '已驳回' })).toBeTruthy()
  })
})
