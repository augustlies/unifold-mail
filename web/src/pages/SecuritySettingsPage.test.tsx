// @vitest-environment jsdom
import { UnifoldClient } from '@unifold/shared'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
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

describe('SecuritySettingsPage 设置页子导航', () => {
  it('默认渲染四个标签并停在「账户」，其余面板惰性不挂载', async () => {
    const server = fakeServer({ [PENDING_BANNER]: [ok({ approvals: [] })] })
    renderPage(server.client)

    const tabs = screen.getAllByRole('tab')
    expect(tabs.map((item) => item.textContent)).toEqual([
      '账户',
      '安全',
      'AI 与审批',
      '备份',
    ])
    expect(tab('账户').getAttribute('aria-selected')).toBe('true')
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('设置')
    expect(screen.getByText('管理登录用户名、密码、界面外观与当前会话。')).toBeTruthy()
    expect(screen.getByRole('tabpanel')).toBeTruthy()

    // 账户标签里同时看到改用户名、改密码、主题、退出登录
    expect(screen.getByRole('button', { name: '修改用户名' })).toBeTruthy()
    expect(screen.getByRole('button', { name: '修改登录密码' })).toBeTruthy()
    expect(screen.getByRole('button', { name: '白瓷（浅色）' })).toBeTruthy()
    expect(screen.getByRole('button', { name: '退出登录' })).toBeTruthy()

    // 未切换的面板不挂载，也就不会发起令牌/审批/审计请求。
    expect(screen.queryByTestId('security-panel-security')).toBeNull()
    expect(screen.queryByTestId('security-panel-ai')).toBeNull()
    expect(screen.queryByTestId('security-panel-backup')).toBeNull()
    expect(server.calls).toEqual([])
  })

  it('切到「AI 与审批」才挂载令牌与审批并写入 ?tab=ai，副标题随之更新', async () => {
    const server = fakeServer({
      [PENDING_BANNER]: [ok({ approvals: [] })],
      [TOKENS]: [ok({ tokens: [] })],
      [APPROVALS]: [ok({ approvals: [] })],
    })
    renderPage(server.client)

    fireEvent.click(tab('AI 与审批'))

    expect(await screen.findByText('还没有 AI 令牌')).toBeTruthy()
    expect(await screen.findByText('没有待确认的发信请求')).toBeTruthy()
    expect(server.calls).toContain(TOKENS)
    expect(server.calls).toContain(APPROVALS)
    expect(window.location.search).toBe('?tab=ai')
    expect(tab('AI 与审批').getAttribute('aria-selected')).toBe('true')
    expect(screen.getByText('管理 AI 访问令牌并查看所有发信审批记录。')).toBeTruthy()
    expect(screen.getByTestId('security-panel-ai').hasAttribute('hidden')).toBe(false)
    expect(screen.getByTestId('security-panel-account').hasAttribute('hidden')).toBe(true)
  })

  it('切到「安全」挂载 TOTP、登出所有设备与审计日志', async () => {
    const server = fakeServer({
      [PENDING_BANNER]: [ok({ approvals: [] })],
      [AUDIT]: [ok({ audit_logs: [], limit: 20, offset: 0 })],
    })
    renderPage(server.client)

    fireEvent.click(tab('安全'))
    expect(await screen.findByText('暂无审计记录')).toBeTruthy()
    expect(screen.getByRole('button', { name: '登出所有设备' })).toBeTruthy()
    expect(server.calls).toContain(AUDIT)
    expect(window.location.search).toBe('?tab=security')
    expect(screen.getByText('管理两步验证、全部设备会话与安全审计日志。')).toBeTruthy()
  })

  it('旧 ?tab=totp 打开「安全」，?tab=approvals 打开「AI 与审批」', async () => {
    window.history.replaceState(null, '', '/?tab=totp')
    const server = fakeServer({
      [PENDING_BANNER]: [ok({ approvals: [] })],
      [AUDIT]: [ok({ audit_logs: [], limit: 20, offset: 0 })],
    })
    renderPage(server.client)
    expect(await screen.findByText('暂无审计记录')).toBeTruthy()
    expect(tab('安全').getAttribute('aria-selected')).toBe('true')

    cleanup()
    window.history.replaceState(null, '', '/?tab=approvals')
    const aiServer = fakeServer({
      [PENDING_BANNER]: [ok({ approvals: [] })],
      [TOKENS]: [ok({ tokens: [] })],
      [APPROVALS]: [ok({ approvals: [] })],
    })
    renderPage(aiServer.client)
    expect(await screen.findByText('没有待确认的发信请求')).toBeTruthy()
    expect(tab('AI 与审批').getAttribute('aria-selected')).toBe('true')
  })

  it('非法 ?tab= 回退到默认标签', () => {
    window.history.replaceState(null, '', '/?tab=unknown')
    const server = fakeServer({ [PENDING_BANNER]: [ok({ approvals: [] })] })
    renderPage(server.client)

    expect(tab('账户').getAttribute('aria-selected')).toBe('true')
    expect(screen.queryByTestId('security-panel-security')).toBeNull()
  })

  it('标签支持键盘左右方向键切换', async () => {
    const server = fakeServer({
      [PENDING_BANNER]: [ok({ approvals: [] })],
      [AUDIT]: [ok({ audit_logs: [], limit: 20, offset: 0 })],
    })
    renderPage(server.client)

    fireEvent.keyDown(tab('账户'), { key: 'ArrowRight' })
    expect(await screen.findByText('暂无审计记录')).toBeTruthy()
    expect(window.location.search).toBe('?tab=security')

    fireEvent.keyDown(tab('安全'), { key: 'ArrowLeft' })
    expect(tab('账户').getAttribute('aria-selected')).toBe('true')
    expect(window.location.search).toBe('?tab=account')
  })

  it('不再在安全中心顶部挂载全局审批横幅（已移至 App 外壳）', () => {
    const server = fakeServer({ [PENDING_BANNER]: [ok({ approvals: [] })] })
    renderPage(server.client)

    expect(server.subscribe).not.toHaveBeenCalled()
    expect(screen.queryByTestId('approval-toast')).toBeNull()
  })

  it('既有 TOTP 功能与退出登录仍可交互（回归）', async () => {
    const server = fakeServer({
      [PENDING_BANNER]: [ok({ approvals: [] })],
      [AUDIT]: [ok({ audit_logs: [], limit: 20, offset: 0 })],
      [TOTP_SETUP]: [
        ok({
          setup_ticket: 'ticket-1',
          secret: 'JBSWY3DPEHPK3PXP',
          otpauth_uri: 'otpauth://totp/Unifold:admin?secret=JBSWY3DPEHPK3PXP',
        }),
      ],
    })
    const { onSignOut } = renderPage(server.client)

    fireEvent.click(screen.getByText('退出登录'))
    expect(onSignOut).toHaveBeenCalledTimes(1)

    fireEvent.click(tab('安全'))
    fireEvent.click(await screen.findByText('开始绑定'))
    expect(await screen.findByText('JBSWY3DPEHPK3PXP')).toBeTruthy()
    expect(server.calls).toContain(TOTP_SETUP)

    const panel = screen.getByTestId('security-panel-security')
    expect(within(panel).getByLabelText('输入验证器显示的 6 位动态码')).toBeTruthy()
  })

  it('传入 deviceSettings 时在账户标签页渲染', () => {
    const server = fakeServer({ [PENDING_BANNER]: [ok({ approvals: [] })] })
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    render(
      <QueryClientProvider client={qc}>
        <SecuritySettingsPage
          client={server.client}
          username="admin"
          onSignOut={vi.fn()}
          deviceSettings={<div data-testid="device-settings-slot">设备工具</div>}
        />
      </QueryClientProvider>,
    )

    const accountPanel = screen.getByTestId('security-panel-account')
    expect(within(accountPanel).getByTestId('device-settings-slot')).toBeTruthy()
  })
})
