// @vitest-environment jsdom
import { UnifoldClient } from '@unifold/shared'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
// 先初始化 i18n 资源（App.tsx 在真实运行时负责），否则页面文案取不到中文。
import '../appI18n'
import { SecuritySettingsPage } from './SecuritySettingsPage'

type Reply = { status: number; body: unknown }

const ok = (data: unknown): Reply => ({ status: 200, body: { data, error: null } })

const TOKENS = 'GET /api/v1/agent-tokens'
const APPROVALS = 'GET /api/v1/approvals?status=pending&limit=20'
const AUDIT = 'GET /api/v1/audit-logs?limit=20'
const PENDING_BANNER = 'GET /api/v1/approvals?status=pending&limit=200'
const TOTP_SETUP = 'POST /api/v1/auth/totp/setup'

/** 按「方法 路径」排队回复；队里只剩一个时重复使用，未登记的请求直接失败。 */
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
  const client = new UnifoldClient({ fetch: fetch as typeof globalThis.fetch })
  // 横幅自带 SSE 订阅：测试里不连真实事件流，只记录订阅次数；连上后触发 onOpen 补拉。
  const subscribe = vi.spyOn(client, 'subscribeEvents').mockImplementation((_onEvent, options) => {
    options?.onOpen?.()
    return { close: vi.fn(), active: true }
  })
  return { client, calls, subscribe }
}

function renderPage(client: UnifoldClient) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  })
  const onSignOut = vi.fn().mockResolvedValue(undefined)
  render(
    <QueryClientProvider client={queryClient}>
      <SecuritySettingsPage client={client} username="admin" onSignOut={onSignOut} />
    </QueryClientProvider>,
  )
  return { onSignOut }
}

function tab(name: string): HTMLElement {
  return screen.getByRole('tab', { name })
}

beforeEach(() => {
  window.history.replaceState(null, '', '/')
})

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

describe('SecuritySettingsPage 安全中心子导航', () => {
  it('默认渲染五个标签并停在「两步验证」，其余面板惰性不挂载', async () => {
    const server = fakeServer({ [PENDING_BANNER]: [ok({ approvals: [] })] })
    renderPage(server.client)

    const tabs = screen.getAllByRole('tab')
    expect(tabs.map((item) => item.textContent)).toEqual([
      '两步验证 (TOTP)',
      'AI 令牌管理',
      '发信待确认审批',
      '安全审计日志',
      '备份与恢复',
    ])
    expect(tab('两步验证 (TOTP)').getAttribute('aria-selected')).toBe('true')
    expect(screen.getByRole('tabpanel')).toBeTruthy()
    expect(screen.getByText('开始绑定')).toBeTruthy()

    // 未切换的面板不挂载，也就不会发起令牌/审批/审计请求。
    expect(screen.queryByTestId('security-panel-tokens')).toBeNull()
    expect(screen.queryByTestId('security-panel-approvals')).toBeNull()
    expect(screen.queryByTestId('security-panel-audit')).toBeNull()
    expect(screen.queryByTestId('security-panel-backup')).toBeNull()
    expect(server.calls).toEqual([PENDING_BANNER])
  })

  it('切到「AI 令牌管理」才挂载 AgentTokensPage 并写入 ?tab=tokens', async () => {
    const server = fakeServer({
      [PENDING_BANNER]: [ok({ approvals: [] })],
      [TOKENS]: [ok({ tokens: [] })],
    })
    renderPage(server.client)

    fireEvent.click(tab('AI 令牌管理'))

    expect(await screen.findByText('还没有 AI 令牌')).toBeTruthy()
    expect(server.calls).toContain(TOKENS)
    expect(window.location.search).toBe('?tab=tokens')
    expect(tab('AI 令牌管理').getAttribute('aria-selected')).toBe('true')
    expect(screen.getByTestId('security-panel-tokens').hasAttribute('hidden')).toBe(false)
    expect(screen.getByTestId('security-panel-totp').hasAttribute('hidden')).toBe(true)
  })

  it('切到审批与审计面板分别挂载对应页面', async () => {
    const server = fakeServer({
      [PENDING_BANNER]: [ok({ approvals: [] })],
      [APPROVALS]: [ok({ approvals: [] })],
      [AUDIT]: [ok({ audit_logs: [], limit: 20, offset: 0 })],
    })
    renderPage(server.client)

    fireEvent.click(tab('发信待确认审批'))
    expect(await screen.findByText('没有待确认的发信请求')).toBeTruthy()
    expect(server.calls).toContain(APPROVALS)

    fireEvent.click(tab('安全审计日志'))
    expect(await screen.findByText('暂无审计记录')).toBeTruthy()
    expect(server.calls).toContain(AUDIT)
    expect(window.location.search).toBe('?tab=audit')
  })

  it('?tab= 直达直接打开对应面板，刷新（重新挂载）后保持', async () => {
    window.history.replaceState(null, '', '/?tab=audit')
    const server = fakeServer({
      [PENDING_BANNER]: [ok({ approvals: [] })],
      [AUDIT]: [ok({ audit_logs: [], limit: 20, offset: 0 })],
    })
    renderPage(server.client)

    expect(await screen.findByText('暂无审计记录')).toBeTruthy()
    expect(tab('安全审计日志').getAttribute('aria-selected')).toBe('true')
    expect(server.calls).not.toContain(TOKENS)

    // 模拟刷新：卸载后按同一 URL 重新挂载。
    cleanup()
    const again = fakeServer({
      [PENDING_BANNER]: [ok({ approvals: [] })],
      [AUDIT]: [ok({ audit_logs: [], limit: 20, offset: 0 })],
    })
    renderPage(again.client)
    expect(await screen.findByText('暂无审计记录')).toBeTruthy()
    expect(tab('安全审计日志').getAttribute('aria-selected')).toBe('true')
  })

  it('非法 ?tab= 回退到默认标签', () => {
    window.history.replaceState(null, '', '/?tab=unknown')
    const server = fakeServer({ [PENDING_BANNER]: [ok({ approvals: [] })] })
    renderPage(server.client)

    expect(tab('两步验证 (TOTP)').getAttribute('aria-selected')).toBe('true')
    expect(screen.queryByTestId('security-panel-audit')).toBeNull()
  })

  it('标签支持键盘左右方向键切换', async () => {
    const server = fakeServer({
      [PENDING_BANNER]: [ok({ approvals: [] })],
      [TOKENS]: [ok({ tokens: [] })],
    })
    renderPage(server.client)

    fireEvent.keyDown(tab('两步验证 (TOTP)'), { key: 'ArrowRight' })
    expect(await screen.findByText('还没有 AI 令牌')).toBeTruthy()
    expect(window.location.search).toBe('?tab=tokens')

    fireEvent.keyDown(tab('AI 令牌管理'), { key: 'ArrowLeft' })
    expect(tab('两步验证 (TOTP)').getAttribute('aria-selected')).toBe('true')
    expect(window.location.search).toBe('?tab=totp')
  })

  it('顶部挂载全局审批横幅（自带 SSE 订阅）', async () => {
    const server = fakeServer({ [PENDING_BANNER]: [ok({ approvals: [] })] })
    renderPage(server.client)

    await waitFor(() => expect(server.subscribe).toHaveBeenCalledTimes(1))
    // 无待批请求时横幅不渲染任何内容，但订阅与补拉已发生。
    expect(server.calls).toContain(PENDING_BANNER)
    expect(screen.queryByTestId('approval-toast')).toBeNull()
  })

  it('既有 TOTP 功能仍可交互（回归）', async () => {
    const server = fakeServer({
      [PENDING_BANNER]: [ok({ approvals: [] })],
      [TOTP_SETUP]: [
        ok({
          setup_ticket: 'ticket-1',
          secret: 'JBSWY3DPEHPK3PXP',
          otpauth_uri: 'otpauth://totp/Unifold:admin?secret=JBSWY3DPEHPK3PXP',
        }),
      ],
    })
    const { onSignOut } = renderPage(server.client)

    fireEvent.click(screen.getByText('开始绑定'))
    expect(await screen.findByText('JBSWY3DPEHPK3PXP')).toBeTruthy()
    expect(server.calls).toContain(TOTP_SETUP)

    const panel = screen.getByTestId('security-panel-totp')
    expect(within(panel).getByLabelText('输入验证器显示的 6 位动态码')).toBeTruthy()

    fireEvent.click(screen.getByText('退出登录'))
    expect(onSignOut).toHaveBeenCalledTimes(1)
  })
})
