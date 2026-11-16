// @vitest-environment jsdom
import { UnifoldClient, type ApprovalListItem } from '@unifold/shared'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { SEAL_SWEEP_DURATION, WOBBLE_APPROVAL } from '../lib/motion'
import { ApprovalsPage } from './ApprovalsPage'

const NOW = Date.UTC(2026, 10, 10, 8, 0, 0)

function makeApproval(overrides: Partial<ApprovalListItem> = {}): ApprovalListItem {
  return {
    id: 'apr-1', status: 'pending', from_account_id: 'acc-1',
    from_account: { id: 'acc-1', email_address: 'me@example.com', display_name: '' },
    to: ['boss@example.com'], cc: [], bcc: [], subject: '周报', body_preview: '本周摘要',
    token_id: 'tok-1', token_name: '写信助手', token_prefix: 'gy_pat_ab12c',
    created_at: NOW, reviewed_at: 0, sent_at: 0, error_message: '',
    ...overrides,
  }
}

const LIST = 'GET /api/v1/approvals?status=pending&limit=20'
const DETAIL = 'GET /api/v1/approvals/apr-1'
const APPROVE = 'POST /api/v1/approvals/apr-1/approve'

const ok = (data: unknown) => ({ status: 200, body: { data, error: null } })

function detail(overrides: Record<string, unknown> = {}) {
  return {
    ...makeApproval(), body_text: '本周完成了三件事', body_html: '', body_html_text: '',
    display_body: 'text', body_mismatch: false, ...overrides,
  }
}

/** 按「方法 路径」排队回复；队里只剩一个时重复使用。 */
function fakeServer(routes: Record<string, Array<{ status: number; body: unknown }>>) {
  const calls: string[] = []
  const fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(String(input), 'http://localhost')
    const key = `${init?.method ?? 'GET'} ${url.pathname}${url.search}`
    calls.push(key)
    const queue = routes[key]
    if (!queue || queue.length === 0) throw new Error(`unexpected request ${key}`)
    const reply = (queue.length > 1 ? queue.shift() : queue[0]) as { status: number; body: unknown }
    return new Response(JSON.stringify(reply.body), {
      status: reply.status, headers: { 'Content-Type': 'application/json' },
    })
  })
  return { fetch, calls, client: new UnifoldClient({ fetch: fetch as typeof globalThis.fetch }) }
}

/** 模拟系统「减少动效」偏好（motion 与本地媒体查询兜底都会读到）。 */
function stubReducedMotion(matches: boolean) {
  vi.stubGlobal('matchMedia', (query: string) => ({
    matches: query.includes('prefers-reduced-motion') ? matches : false,
    media: query,
    onchange: null,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
    addListener: vi.fn(),
    removeListener: vi.fn(),
    dispatchEvent: vi.fn(),
  }))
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

async function card(): Promise<HTMLElement> {
  return (await screen.findByTestId('approval-card')) as HTMLElement
}

/** 展开全文并勾选「我已阅读」，等「批准」解锁。 */
async function readFullBody(target: HTMLElement) {
  fireEvent.click(within(target).getByRole('button', { name: '查看全文' }))
  fireEvent.click(await within(target).findByTestId('approval-read-confirm'))
  await waitFor(() => expect(
    (within(target).getByRole('button', { name: '批准' }) as HTMLButtonElement).disabled,
  ).toBe(false))
}

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

describe('审批卡白瓷动效与发信审批闸', () => {
  it('轻晃与落款令牌：峰值 ≤ 0.45deg、单次 420ms', () => {
    expect(Math.max(...WOBBLE_APPROVAL.rotate.map((value) => Math.abs(value)))).toBeLessThanOrEqual(0.45)
    expect(SEAL_SWEEP_DURATION).toBeCloseTo(0.42)
  })

  it('待批准卡悬停轻晃：单次旋转且幅度 ≤ 0.45deg', async () => {
    const server = fakeServer({ [LIST]: [ok({ approvals: [makeApproval()] })] })
    renderPage(server.client)
    const target = await card()

    fireEvent.pointerOver(target)
    const wrapper = target.closest('li') as HTMLElement
    await waitFor(() => expect(wrapper.getAttribute('style') ?? '').toContain('rotate('))
    const angle = Number(/rotate\((-?[\d.]+)deg\)/.exec(wrapper.getAttribute('style') ?? '')?.[1])
    expect(Math.abs(angle)).toBeLessThanOrEqual(0.45)
  })

  it('未读全文点「批准」：只展开并聚焦勾选框，不发请求也不播放落款完成态', async () => {
    const server = fakeServer({ [LIST]: [ok({ approvals: [makeApproval()] })], [DETAIL]: [ok(detail())] })
    renderPage(server.client)
    const target = await card()

    fireEvent.click(within(target).getByRole('button', { name: '批准' }))
    const box = (await within(target).findByTestId('approval-read-confirm')) as HTMLInputElement
    await waitFor(() => expect(document.activeElement).toBe(box))
    expect(screen.queryByTestId('approval-seal-sweep')).toBeNull()
    expect(server.calls).toEqual([LIST, DETAIL])
  })

  it('读完勾选后点「批准」：正常调 approveApproval 并掠过青花落款釉光', async () => {
    const server = fakeServer({
      [LIST]: [ok({ approvals: [makeApproval()] })],
      [DETAIL]: [ok(detail())],
      [APPROVE]: [ok(makeApproval({ status: 'approved_sent', sent_at: NOW }))],
    })
    renderPage(server.client)
    const target = await card()
    await readFullBody(target)

    fireEvent.click(within(target).getByRole('button', { name: '批准' }))
    expect(screen.getByTestId('approval-seal-sweep')).toBeTruthy()
    await waitFor(() => expect(server.calls).toContain(APPROVE))
  })

  it('body_mismatch 永久禁批：勾选后「批准」仍禁用且不发请求', async () => {
    const server = fakeServer({
      [LIST]: [ok({ approvals: [makeApproval()] })],
      [DETAIL]: [ok(detail({ body_mismatch: true }))],
    })
    renderPage(server.client)
    const target = await card()

    fireEvent.click(within(target).getByRole('button', { name: '查看全文' }))
    await within(target).findByTestId('approval-body-mismatch')
    fireEvent.click(within(target).getByTestId('approval-read-confirm'))
    const approve = within(target).getByRole('button', { name: '批准' }) as HTMLButtonElement
    await waitFor(() => expect(approve.disabled).toBe(true))
    fireEvent.click(approve)
    expect(server.calls).toEqual([LIST, DETAIL])
  })

  it('prefers-reduced-motion：凸起瓷砖照常渲染，悬停不旋转、批准不扫釉光', async () => {
    stubReducedMotion(true)
    const server = fakeServer({
      [LIST]: [ok({ approvals: [makeApproval()] })],
      [DETAIL]: [ok(detail())],
      [APPROVE]: [ok(makeApproval({ status: 'approved_sent', sent_at: NOW }))],
    })
    renderPage(server.client)
    const target = await card()

    // 凸起白瓷砖是静态层级，不依赖动效：减少动效下仍保留。
    expect(target.className).toContain('bg-porcelain-raised')
    expect(target.className).toContain('shadow-porcelain-raised')
    fireEvent.pointerOver(target)
    expect(target.closest('li')?.getAttribute('style') ?? '').not.toContain('rotate')

    await readFullBody(target)
    fireEvent.click(within(target).getByRole('button', { name: '批准' }))
    expect(screen.queryByTestId('approval-seal-sweep')).toBeNull()
    await waitFor(() => expect(server.calls).toContain(APPROVE))
  })
})
