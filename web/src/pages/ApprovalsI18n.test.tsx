// @vitest-environment jsdom
import { UnifoldClient, type ApprovalListItem, type CreateAgentTokenResult } from '@unifold/shared'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { setLocalePreference } from '../appI18n'
import { McpConfigSnippetModal } from '../components/McpConfigSnippetModal'
import { APPROVAL_FILTERS, APPROVAL_STATUS_LABEL_KEYS, ApprovalStatusFilter, LoadMoreButton } from './ApprovalStatusFilter'
import { ApprovalsPage } from './ApprovalsPage'

const CJK = /[\u4e00-\u9fa5]/
const NOW = Date.UTC(2026, 10, 10, 8, 0, 0)
const PLAINTEXT = 'gy_pat_ab12cdefghijklmnopqrstuvwxyz012345'

function makeApproval(overrides: Partial<ApprovalListItem> = {}): ApprovalListItem {
  return {
    id: 'apr-1',
    status: 'pending',
    from_account_id: 'acc-1',
    from_account: { id: 'acc-1', email_address: 'me@example.com', display_name: '' },
    to: ['boss@example.com'],
    cc: [],
    bcc: [],
    subject: 'Weekly report',
    body_preview: 'Three things done',
    token_id: 'tok-1',
    token_name: 'Inbox assistant',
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

/** 按「方法 路径」排队回复；队里只剩一个时重复使用。 */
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
const REJECT = 'POST /api/v1/approvals/apr-1/reject'

function renderPage(client: UnifoldClient) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  })
  return render(
    <QueryClientProvider client={queryClient}>
      <ApprovalsPage client={client} />
    </QueryClientProvider>,
  )
}

function makeCreated(overrides: Partial<CreateAgentTokenResult> = {}): CreateAgentTokenResult {
  return {
    id: 'tok-new',
    user_id: 'u1',
    name: 'Inbox assistant',
    token_prefix: 'gy_pat_ab12c',
    permission_level: 'read',
    allowed_account_ids: ['*'],
    require_send_approval: true,
    daily_send_limit: 50,
    expires_at: 0,
    last_used_at: 0,
    revoked_at: 0,
    created_at: 0,
    token: PLAINTEXT,
    ...overrides,
  }
}

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  setLocalePreference('zh-CN')
})

describe('ApprovalStatusFilter 双语化', () => {
  it('状态与筛选项只存词典 key', () => {
    expect(APPROVAL_STATUS_LABEL_KEYS).toEqual({
      pending: 'approvals.status.pending',
      approved_sent: 'approvals.status.approved_sent',
      auto_sent: 'approvals.status.auto_sent',
      rejected: 'approvals.status.rejected',
      failed: 'approvals.status.failed',
    })
    expect(APPROVAL_FILTERS.map((option) => option.labelKey)).toEqual([
      'approvals.filter.all',
      'approvals.status.pending',
      'approvals.status.approved_sent',
      'approvals.status.auto_sent',
      'approvals.status.rejected',
      'approvals.status.failed',
    ])
    for (const option of APPROVAL_FILTERS) expect(option.labelKey).not.toMatch(CJK)
  })

  it('zh-CN 下筛选栏与加载更多显示中文', () => {
    render(<ApprovalStatusFilter value="pending" onChange={() => {}} />)
    expect(screen.getByRole('tablist').getAttribute('aria-label')).toBe('按状态筛选发信记录')
    expect(screen.getAllByRole('tab').map((tab) => tab.textContent)).toEqual([
      '全部', '待确认', '已批准发出', '免确认直发', '已驳回', '发送失败',
    ])

    cleanup()
    render(<LoadMoreButton loaded={20} hasMore loading={false} onLoadMore={() => {}} />)
    expect(screen.getByText('已加载 20 条')).toBeTruthy()
    expect(screen.getByRole('button', { name: '加载更多' })).toBeTruthy()
  })

  it('en-US 下筛选栏与加载更多显示英文且不再出现中文', () => {
    setLocalePreference('en-US')
    const page = render(<ApprovalStatusFilter value="all" onChange={() => {}} />)
    expect(screen.getByRole('tablist').getAttribute('aria-label')).toBe('Filter send records by status')
    expect(screen.getAllByRole('tab').map((tab) => tab.textContent)).toEqual([
      'All', 'Pending', 'Approved and sent', 'Sent without approval', 'Rejected', 'Send failed',
    ])
    expect(page.container.textContent).not.toMatch(CJK)

    cleanup()
    const more = render(<LoadMoreButton loaded={20} hasMore loading onLoadMore={() => {}} />)
    expect(screen.getByText('20 loaded')).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Loading…' })).toBeTruthy()
    expect(more.container.textContent).not.toMatch(CJK)
  })
})

describe('ApprovalsPage 双语化', () => {
  it('zh-CN 下标题、空态与卡片显示中文', async () => {
    const server = fakeServer({ [LIST]: [ok({ approvals: [makeApproval()] })] })
    renderPage(server.client)

    expect(screen.getByRole('heading', { name: '待确认' })).toBeTruthy()
    const card = (await screen.findByTestId('approval-card')) as HTMLElement
    expect(within(card).getByTestId('approval-status').textContent).toBe('待确认')
    expect(within(card).getByRole('button', { name: '查看全文' })).toBeTruthy()
    expect(within(card).getByRole('button', { name: '批准' })).toBeTruthy()
    expect(within(card).getByRole('button', { name: '驳回' })).toBeTruthy()
    expect(within(card).getByText('发件邮箱：')).toBeTruthy()
    expect(within(card).getByText('收件人：')).toBeTruthy()
    expect(within(card).getByText('发起令牌：')).toBeTruthy()
    expect(within(card).getByText('提交时间：')).toBeTruthy()
  })

  it('zh-CN 下空态与驳回提示显示中文', async () => {
    const server = fakeServer({
      [LIST]: [ok({ approvals: [makeApproval()] }), ok({ approvals: [] })],
      [REJECT]: [ok(makeApproval({ status: 'rejected', reviewed_at: NOW }))],
    })
    renderPage(server.client)

    const card = (await screen.findByTestId('approval-card')) as HTMLElement
    fireEvent.click(within(card).getByRole('button', { name: '驳回' }))
    fireEvent.click(within(await screen.findByRole('alertdialog')).getByRole('button', { name: '驳回' }))
    expect(await screen.findByText('已驳回。')).toBeTruthy()
    expect(await screen.findByText('没有待确认的发信请求')).toBeTruthy()
  })

  it('en-US 下页面、卡片与空态显示英文且不再出现中文', async () => {
    setLocalePreference('en-US')
    const server = fakeServer({
      [LIST]: [ok({ approvals: [makeApproval()] }), ok({ approvals: [] })],
      [REJECT]: [ok(makeApproval({ status: 'rejected', reviewed_at: NOW }))],
    })
    const page = renderPage(server.client)

    expect(screen.getByRole('heading', { name: 'Pending' })).toBeTruthy()
    const card = (await screen.findByTestId('approval-card')) as HTMLElement
    expect(within(card).getByTestId('approval-status').textContent).toBe('Pending')
    expect(within(card).getByRole('button', { name: 'View full text' })).toBeTruthy()
    expect(within(card).getByRole('button', { name: 'Approve' })).toBeTruthy()
    expect(within(card).getByText('From mailbox:')).toBeTruthy()
    expect(within(card).getByText('Recipients:')).toBeTruthy()
    expect(within(card).getByText('Requested by token:')).toBeTruthy()
    expect(within(card).getByText('Submitted:')).toBeTruthy()
    expect(page.container.textContent).not.toMatch(CJK)

    fireEvent.click(within(card).getByRole('button', { name: 'Reject' }))
    fireEvent.click(within(await screen.findByRole('alertdialog')).getByRole('button', { name: 'Reject' }))
    expect(await screen.findByText('Rejected.')).toBeTruthy()
    expect(await screen.findByText('No pending send requests')).toBeTruthy()
    expect(page.container.textContent).not.toMatch(CJK)
  })

  it('en-US 下历史记录的状态徽章、失败原因与免确认直发标注取英文词典', async () => {
    setLocalePreference('en-US')
    const server = fakeServer({
      [LIST]: [ok({ approvals: [] })],
      'GET /api/v1/approvals?limit=20': [
        ok({
          approvals: [
            makeApproval({ id: 'f-1', status: 'failed', error_message: 'SMTP rejected' }),
            makeApproval({ id: 'a-1', status: 'auto_sent', token_prefix: 'gy_pat_zz99x', sent_at: NOW }),
          ],
        }),
      ],
    })
    const page = renderPage(server.client)

    await screen.findByText('No pending send requests')
    fireEvent.click(screen.getByRole('tab', { name: 'All' }))
    await waitFor(() => expect(screen.queryAllByTestId('approval-card')).toHaveLength(2))
    const [failed, auto] = screen.queryAllByTestId('approval-card') as [HTMLElement, HTMLElement]
    expect(within(failed).getByTestId('approval-status').textContent).toBe('Send failed')
    expect(within(failed).getByTestId('approval-error').textContent).toBe(
      'Failure reason: SMTP rejected',
    )
    expect(within(auto).getByTestId('approval-status').textContent).toBe('Sent without approval')
    expect(within(auto).getByText('Sent without approval · token gy_pat_zz99x…')).toBeTruthy()
    expect(page.container.textContent).not.toMatch(CJK)
  })

  it('en-US 下加载失败提示与重试按钮取英文词典', async () => {
    setLocalePreference('en-US')
    const server = fakeServer({ [LIST]: [fail(401, 'ERR_INVALID_CREDENTIALS')] })
    const page = renderPage(server.client)

    const alert = await screen.findByRole('alert')
    expect(within(alert).getByText('Your session expired. Sign in again.')).toBeTruthy()
    expect(within(alert).getByRole('button', { name: 'Retry' })).toBeTruthy()
    expect(page.container.textContent).not.toMatch(CJK)
  })
})

describe('McpConfigSnippetModal 双语化', () => {
  it('zh-CN 下弹窗显示中文', () => {
    render(<McpConfigSnippetModal created={makeCreated()} onClose={() => {}} />)

    expect(screen.getByRole('heading', { name: '接入 AI 助手' })).toBeTruthy()
    expect(screen.getByText('只显示一次：关闭后无法再次查看，请立即复制保存')).toBeTruthy()
    expect(screen.getByText(/令牌「Inbox assistant」的完整明文只显示这一次/)).toBeTruthy()
    expect(screen.getByRole('button', { name: '复制令牌' })).toBeTruthy()
    expect(screen.getByRole('button', { name: '复制说明' })).toBeTruthy()
    expect(screen.getByRole('button', { name: '我已保存，关闭' })).toBeTruthy()
    expect(screen.queryByRole('tablist')).toBeNull()
  })

  it('en-US 下弹窗显示英文且不再出现中文', () => {
    setLocalePreference('en-US')
    const page = render(<McpConfigSnippetModal created={makeCreated()} onClose={() => {}} />)

    expect(screen.getByRole('heading', { name: 'Connect an AI assistant' })).toBeTruthy()
    expect(
      screen.getByText('Shown only once: you cannot view this again after closing. Copy and save it now.'),
    ).toBeTruthy()
    expect(screen.getByText(/The full token for “Inbox assistant” is shown only this once/)).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Copy token' })).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Copy instructions' })).toBeTruthy()
    expect(screen.getByRole('button', { name: 'I saved it, close' })).toBeTruthy()
    expect(screen.queryByRole('tablist')).toBeNull()
    expect(screen.getByTestId('mcp-setup-instructions').textContent).toContain('${UNIFOLD_TOKEN}')
    expect(page.container.textContent).not.toMatch(CJK)
  })

  it('en-US 下关闭二次确认与复制失败提示取英文词典', async () => {
    setLocalePreference('en-US')
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false)
    render(<McpConfigSnippetModal created={makeCreated()} onClose={() => {}} />)

    fireEvent.click(screen.getByRole('button', { name: 'Close' }))
    expect(confirm).toHaveBeenCalledWith(
      'After closing you cannot see this token again and would have to create a new one. Close anyway?',
    )

    fireEvent.click(screen.getByRole('button', { name: 'Copy token' }))
    expect((await screen.findAllByText('Copy failed. Select the text and copy it manually.')).length)
      .toBeGreaterThan(0)
  })
})
