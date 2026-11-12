// @vitest-environment jsdom
import { UnifoldClient, type ApprovalListItem, type ApprovalStatus } from '@unifold/shared'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { APPROVALS_PAGE_SIZE, ApprovalsPage } from './ApprovalsPage'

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

/** 生成 n 条记录，id 带前缀，created_at 依次递减（倒序）。 */
function page(prefix: string, n: number, overrides: Partial<ApprovalListItem> = {}): ApprovalListItem[] {
  return Array.from({ length: n }, (_, i) =>
    makeApproval({ id: `${prefix}-${i}`, subject: `${prefix} 第 ${i} 封`, created_at: NOW - i * 1000, ...overrides }),
  )
}

type Reply = { status: number; body: unknown }

function ok(data: unknown): Reply {
  return { status: 200, body: { data, error: null } }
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
  return { calls, client: new UnifoldClient({ fetch: fetch as typeof globalThis.fetch }) }
}

const LIMIT = `limit=${APPROVALS_PAGE_SIZE}`

function listKey(status?: ApprovalStatus, offset?: number): string {
  const parts = [status ? `status=${status}` : '', LIMIT, offset ? `offset=${offset}` : ''].filter(Boolean)
  return `GET /api/v1/approvals?${parts.join('&')}`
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

function chooseFilter(label: string) {
  fireEvent.click(screen.getByRole('tab', { name: label }))
}

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

describe('ApprovalsPage 发信记录筛选与分页', () => {
  it('默认「待确认」，各筛选项请求对应的 status 参数，「全部」不带 status', async () => {
    const cases: Array<[string, ApprovalStatus | undefined]> = [
      ['已批准发出', 'approved_sent'],
      ['免确认直发', 'auto_sent'],
      ['已驳回', 'rejected'],
      ['发送失败', 'failed'],
      ['全部', undefined],
      ['待确认', 'pending'],
    ]
    const routes: Record<string, ReturnType<typeof ok>[]> = {}
    for (const [, status] of cases) {
      routes[listKey(status)] = [ok({ approvals: [makeApproval({ id: `id-${status ?? 'all'}`, status: status ?? 'rejected' })] })]
    }
    const server = fakeServer(routes)
    renderPage(server.client)

    await waitFor(() => expect(cards()).toHaveLength(1))
    expect(server.calls).toEqual([listKey('pending')])
    expect(screen.getByRole('tab', { name: '待确认' }).getAttribute('aria-selected')).toBe('true')

    for (const [label, status] of cases.slice(0, 5)) {
      chooseFilter(label)
      await waitFor(() => expect(server.calls).toContain(listKey(status)))
      expect(screen.getByRole('tab', { name: label }).getAttribute('aria-selected')).toBe('true')
      await waitFor(() => expect(cards()).toHaveLength(1))
    }
    expect(server.calls.slice(0, 6)).toEqual([
      listKey('pending'),
      listKey('approved_sent'),
      listKey('auto_sent'),
      listKey('rejected'),
      listKey('failed'),
      listKey(),
    ])
  })

  it('历史记录不显示批准/驳回按钮，并标注状态徽章', async () => {
    const server = fakeServer({
      [listKey('pending')]: [ok({ approvals: [] })],
      [listKey('approved_sent')]: [
        ok({ approvals: [makeApproval({ status: 'approved_sent', sent_at: NOW + 5000 })] }),
      ],
    })
    renderPage(server.client)

    expect(await screen.findByText('没有待确认的发信请求')).toBeTruthy()
    chooseFilter('已批准发出')
    const card = (await screen.findByTestId('approval-card')) as HTMLElement
    expect(within(card).getByTestId('approval-status').textContent).toBe('已批准发出')
    expect(within(card).queryByRole('button', { name: '批准' })).toBeNull()
    expect(within(card).queryByRole('button', { name: '驳回' })).toBeNull()
    expect(within(card).getByText(new Date(NOW + 5000).toLocaleString('zh-CN', { hour12: false }))).toBeTruthy()
  })

  it('「加载更多」按 offset 拉下一页并拼接，最后一页不足一页后按钮消失', async () => {
    const server = fakeServer({
      [listKey('pending')]: [ok({ approvals: [] })],
      [listKey()]: [ok({ approvals: page('p1', APPROVALS_PAGE_SIZE) })],
      [listKey(undefined, APPROVALS_PAGE_SIZE)]: [ok({ approvals: page('p2', 3) })],
    })
    renderPage(server.client)

    await screen.findByText('没有待确认的发信请求')
    chooseFilter('全部')
    await waitFor(() => expect(cards()).toHaveLength(APPROVALS_PAGE_SIZE))
    expect(screen.getByText(`已加载 ${APPROVALS_PAGE_SIZE} 条`)).toBeTruthy()

    fireEvent.click(screen.getByRole('button', { name: '加载更多' }))
    await waitFor(() => expect(cards()).toHaveLength(APPROVALS_PAGE_SIZE + 3))
    expect(server.calls).toEqual([listKey('pending'), listKey(), listKey(undefined, APPROVALS_PAGE_SIZE)])

    const subjects = cards().map((card) => within(card).getByText(/第 \d+ 封/).textContent)
    expect(subjects[0]).toBe('p1 第 0 封')
    expect(subjects[APPROVALS_PAGE_SIZE - 1]).toBe(`p1 第 ${APPROVALS_PAGE_SIZE - 1} 封`)
    expect(subjects[APPROVALS_PAGE_SIZE]).toBe('p2 第 0 封')
    expect(screen.queryByRole('button', { name: '加载更多' })).toBeNull()
    expect(screen.getByText(`已加载 ${APPROVALS_PAGE_SIZE + 3} 条`)).toBeTruthy()
  })

  it('failed 记录展示 error_message，auto_sent 标注免确认直发与令牌前缀', async () => {
    const server = fakeServer({
      [listKey('pending')]: [ok({ approvals: [] })],
      [listKey()]: [
        ok({
          approvals: [
            makeApproval({ id: 'f-1', status: 'failed', error_message: 'SMTP 服务器拒收：收件人不存在' }),
            makeApproval({ id: 'a-1', status: 'auto_sent', token_prefix: 'gy_pat_zz99x', sent_at: NOW }),
          ],
        }),
      ],
    })
    renderPage(server.client)

    await screen.findByText('没有待确认的发信请求')
    chooseFilter('全部')
    await waitFor(() => expect(cards()).toHaveLength(2))
    const [failed, auto] = cards() as [HTMLElement, HTMLElement]
    expect(within(failed).getByTestId('approval-error').textContent).toBe('失败原因：SMTP 服务器拒收：收件人不存在')
    expect(within(failed).getByTestId('approval-status').textContent).toBe('发送失败')
    expect(within(auto).getByTestId('approval-status').textContent).toBe('免确认直发')
    expect(within(auto).getByText('免确认直发 · 令牌 gy_pat_zz99x…')).toBeTruthy()
    expect(within(auto).queryByTestId('approval-error')).toBeNull()
  })

  it('在「全部」筛选下批准后重新拉取当前筛选（含已加载的分页）', async () => {
    const first = page('p1', APPROVALS_PAGE_SIZE)
    const server = fakeServer({
      [listKey('pending')]: [ok({ approvals: [] })],
      [listKey()]: [
        ok({ approvals: first }),
        ok({ approvals: [makeApproval({ id: 'p1-0', subject: 'p1 第 0 封', status: 'approved_sent' }), ...first.slice(1)] }),
      ],
      [listKey(undefined, APPROVALS_PAGE_SIZE)]: [ok({ approvals: page('p2', 1, { status: 'rejected' }) })],
      ['GET /api/v1/approvals/p1-0']: [ok({
        ...makeApproval({ id: 'p1-0' }), body_text: '正文', body_html: '', body_html_text: '',
        display_body: 'text', body_mismatch: false,
      })],
      ['POST /api/v1/approvals/p1-0/approve']: [ok(makeApproval({ id: 'p1-0', status: 'approved_sent' }))],
    })
    renderPage(server.client)

    await screen.findByText('没有待确认的发信请求')
    chooseFilter('全部')
    await waitFor(() => expect(cards()).toHaveLength(APPROVALS_PAGE_SIZE))
    fireEvent.click(screen.getByRole('button', { name: '加载更多' }))
    await waitFor(() => expect(cards()).toHaveLength(APPROVALS_PAGE_SIZE + 1))

    const target = cards()[0] as HTMLElement
    fireEvent.click(within(target).getByRole('button', { name: '查看全文' }))
    fireEvent.click(await within(target).findByTestId('approval-read-confirm'))
    await waitFor(() => expect((within(target).getByRole('button', { name: '批准' }) as HTMLButtonElement).disabled).toBe(false))
    fireEvent.click(within(target).getByRole('button', { name: '批准' }))
    expect(await screen.findByText('已批准，正在后台发送，结果会自动更新。')).toBeTruthy()
    await waitFor(() =>
      expect(within(cards()[0] as HTMLElement).getByTestId('approval-status').textContent).toBe('已批准发出'),
    )
    expect(server.calls).toEqual([
      listKey('pending'),
      listKey(),
      listKey(undefined, APPROVALS_PAGE_SIZE),
      'GET /api/v1/approvals/p1-0',
      'POST /api/v1/approvals/p1-0/approve',
      listKey(),
      listKey(undefined, APPROVALS_PAGE_SIZE),
    ])
  })

  it('在「待确认」筛选下驳回后重新拉取当前筛选，已处理项被移除', async () => {
    const server = fakeServer({
      [listKey('pending')]: [ok({ approvals: [makeApproval()] }), ok({ approvals: [] })],
      ['POST /api/v1/approvals/apr-1/reject']: [ok(makeApproval({ status: 'rejected' }))],
    })
    renderPage(server.client)

    const card = (await screen.findByTestId('approval-card')) as HTMLElement
    fireEvent.click(within(card).getByRole('button', { name: '驳回' }))
    fireEvent.click(within(await screen.findByRole('alertdialog')).getByRole('button', { name: '驳回' }))
    expect(await screen.findByText('已驳回。')).toBeTruthy()
    await waitFor(() => expect(cards()).toHaveLength(0))
    expect(server.calls).toEqual([listKey('pending'), 'POST /api/v1/approvals/apr-1/reject', listKey('pending')])
  })
})
