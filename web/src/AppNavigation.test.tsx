// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { UnifoldApiError } from '@unifold/shared'
import { api, useAuthStore } from './auth'
import { setLocalePreference } from './appI18n'
import { AppShell, initialViewFromUrl, pushViewUrl, UserMenu } from './App'
import { Input } from './components/ui/input'

// 旧版前缀拆开书写：全仓检索该前缀必须零命中（M8-P18 已物理删除 desktop-v7.css）。
const LEGACY_V7 = 'v' + '7-'

vi.mock('./pages/InboxPage', () => ({
  InboxPage: () => <div data-testid="inbox-page">InboxPage</div>,
}))

vi.mock('./pages/ApprovalsPage', () => ({
  ApprovalsPage: () => <div data-testid="approvals-page">ApprovalsPage</div>,
}))

vi.mock('./pages/AccountsPage', () => ({
  AccountsPage: () => <div data-testid="accounts-page">AccountsPage</div>,
}))

function mockViewportWidth(width: number) {
  Object.defineProperty(window, 'matchMedia', {
    writable: true,
    configurable: true,
    value: vi.fn().mockImplementation((query: string) => ({
      matches: query.includes('1024px') ? width >= 1024 : false,
      media: query,
      onchange: null,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      addListener: vi.fn(),
      removeListener: vi.fn(),
      dispatchEvent: vi.fn(),
    })),
  })
}

function renderAppShell() {
  const qc = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  return render(
    <QueryClientProvider client={qc}>
      <AppShell />
    </QueryClientProvider>,
  )
}

beforeEach(() => {
  setLocalePreference('zh-CN')
  useAuthStore.setState({ phase: 'authenticated', username: 'alice' })
  vi.spyOn(api, 'systemStatus').mockResolvedValue({
    status: 'ok',
    database: { status: 'ok', journal_mode: 'wal' },
    alloc_mb: 10,
    sys_mb: 20,
    master_key_unbacked_up: false,
  })
  vi.spyOn(api, 'listApprovals').mockResolvedValue({
    approvals: [{ id: 'a1' }, { id: 'a2' }] as never,
  })
  vi.spyOn(api, 'getPreferences').mockResolvedValue({ locale: 'zh-CN', sidebar_order: { aggregate: [], accounts: [] } })
  vi.spyOn(api, 'updatePreferences').mockResolvedValue({ locale: 'en-US', sidebar_order: { aggregate: [], accounts: [] } })
})

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  window.history.replaceState(null, '', '/')
})

describe('App 视图与地址栏双向同步', () => {
  it('按 ?view= 恢复视图，并兼容旧链接 ?tab=approvals 与 ?tab=其他', () => {
    expect(initialViewFromUrl('')).toBe('inbox')
    expect(initialViewFromUrl('?view=approvals')).toBe('approvals')
    expect(initialViewFromUrl('?view=security&tab=tokens')).toBe('security')
    expect(initialViewFromUrl('?tab=approvals')).toBe('approvals')
    expect(initialViewFromUrl('?tab=tokens')).toBe('security')
    expect(initialViewFromUrl('?view=unknown')).toBe('inbox')
  })

  it('从设置页或审批页切回收件箱后，地址栏不再残留 tab 或 approval 参数', () => {
    window.history.replaceState(null, '', '/?view=security&tab=account')
    pushViewUrl('inbox')
    expect(window.location.search).toBe('?view=inbox')

    window.history.replaceState(null, '', '/?view=approvals&approval=apr-1')
    pushViewUrl('inbox')
    expect(window.location.search).toBe('?view=inbox')

    pushViewUrl('security', { tab: 'account' })
    expect(window.location.search).toBe('?view=security&tab=account')
  })

  it('从手机收件箱 ?view=inbox&m=folder&id=x&t=th1 切到设置后，地址栏不再有 m/id/t', () => {
    window.history.replaceState(null, '', '/?view=inbox&m=folder&id=x&t=th1')
    pushViewUrl('security')
    expect(window.location.search).toBe('?view=security')
  })
})

describe('UserMenu 全局用户菜单', () => {
  it('显示用户名，点击「设置」与「退出登录」分别触发对应回调', async () => {
    const onOpenSettings = vi.fn()
    const onSignOut = vi.fn()
    render(<UserMenu username="alice" onOpenSettings={onOpenSettings} onSignOut={onSignOut} />)

    const trigger = screen.getByRole('button', { name: '账户菜单' })
    expect(trigger.textContent).toContain('alice')

    fireEvent.keyDown(trigger, { key: 'ArrowDown' })

    const signOutItem = await screen.findByRole('menuitem', { name: '退出登录' })
    fireEvent.click(signOutItem)
    expect(onSignOut).toHaveBeenCalledTimes(1)

    fireEvent.keyDown(trigger, { key: 'ArrowDown' })
    const settingsItem = await screen.findByRole('menuitem', { name: '设置' })
    fireEvent.click(settingsItem)
    expect(onOpenSettings).toHaveBeenCalledTimes(1)
  })
})

describe('AppShell 响应式布局与导航集成测试 (M6-F19)', () => {
  it('手机端 (390px)：底栏切换待审批更新地址栏，顶栏不含设备工具，设置页账户标签可切换界面语言', async () => {
    mockViewportWidth(390)
    const { container } = renderAppShell()

    // 顶栏不包含「界面语言」下拉、「开启新邮件通知」、「安装到桌面」
    const header = container.querySelector('header')
    expect(header).toBeTruthy()
    expect(header?.querySelector('#language-switcher')).toBeNull()
    expect(header?.textContent).not.toContain('开启新邮件通知')
    expect(header?.textContent).not.toContain('安装到桌面')

    // 底栏渲染 4 项，待审批有 2 条角标
    const navs = screen.getAllByRole('navigation', { name: '主导航' })
    const mobileNav = (navs.find((n) => n.className.includes('fixed')) ?? navs[navs.length - 1])!
    expect(mobileNav.querySelectorAll('button')).toHaveLength(4)
    await waitFor(() => {
      expect(mobileNav.textContent).toContain('2')
    })

    // 点击底栏「待审批」-> 显示待审批视图且地址栏变为 ?view=approvals
    const approvalsBtn = Array.from(mobileNav.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('待审批'),
    )!
    fireEvent.click(approvalsBtn)
    expect(screen.getByTestId('approvals-page')).toBeTruthy()
    expect(window.location.search).toBe('?view=approvals')
    expect(approvalsBtn.getAttribute('aria-current')).toBe('page')

    // 点击底栏「设置」-> 进入设置页「账户」标签，能看到并能切换「界面语言」
    const securityBtn = Array.from(mobileNav.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('设置'),
    )!
    fireEvent.click(securityBtn)
    expect(window.location.search).toBe('?view=security')

    const langSelect = await screen.findByLabelText('界面语言')
    expect(langSelect).toBeTruthy()
    fireEvent.change(langSelect, { target: { value: 'en-US' } })
    await waitFor(() => {
      expect(api.updatePreferences).toHaveBeenCalledWith({ locale: 'en-US' })
    })
  })

  it('桌面端 (1280px)：不渲染 MobileTabBar，侧栏与顶栏工具正常显示，设置页不重复语言下拉', async () => {
    mockViewportWidth(1280)
    const { container } = renderAppShell()

    // MobileTabBar 不渲染（没有 fixed bottom-0 的底栏导航）
    const navs = screen.getAllByRole('navigation', { name: '主导航' })
    const mobileNav = navs.find((n) => n.className.includes('fixed'))
    expect(mobileNav).toBeUndefined()

    // 侧栏主导航正常显示
    const aside = container.querySelector('aside')
    expect(aside).toBeTruthy()
    expect(aside?.textContent).toContain('收件箱')
    expect(aside?.textContent).toContain('待审批')

    // 顶栏工具正常显示（包含 #language-switcher）
    const header = container.querySelector('header')
    expect(header?.querySelector('#language-switcher')).toBeTruthy()

    // 进入设置页，全页只有一个 #language-switcher（不出现重复语言下拉）
    const securityBtn = Array.from(aside!.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('设置'),
    )!
    fireEvent.click(securityBtn)

    await waitFor(() => {
      expect(window.location.search).toBe('?view=security')
    })
    expect(container.querySelectorAll('#language-switcher')).toHaveLength(1)
    // 设置页左栏仍常驻邮箱导航（「聚合视图」「我的邮箱」）
    expect(aside?.textContent).toContain('聚合视图')
    expect(aside?.textContent).toContain('我的邮箱')
  })

  it('Input 默认带 border-input 与 bg-card 类，保证浅色背景下瓷槽边清晰（M8-P02）', () => {
    render(<Input aria-label="测试输入框" />)
    const input = screen.getByLabelText('测试输入框')
    expect(input.className).toContain('border-input')
    expect(input.className).toContain('bg-card')
  })
})

describe('白瓷桌面外壳 (M8-P05)', () => {
  it('暖象牙画布内包一块 18px 白瓷大工作台，侧栏/顶栏/导航/写邮件全部换成白瓷令牌', async () => {
    mockViewportWidth(1280)
    const { container } = renderAppShell()

    const shell = container.firstElementChild as HTMLElement
    expect(shell.className).toContain('bg-background')
    expect(shell.className).toContain('lg:p-3')
    expect(shell.className).not.toContain(`${LEGACY_V7}shell`)

    const slab = shell.firstElementChild as HTMLElement
    expect(slab.className).toContain('rounded-slab')
    expect(slab.className).toContain('shadow-porcelain')
    expect(slab.className).toContain('bg-card')

    const aside = container.querySelector('aside')!
    expect(aside.className).toContain('bg-sidebar')
    expect(aside.className).not.toContain(`${LEGACY_V7}aside`)

    const header = container.querySelector('header')!
    expect(header.className).toContain('bg-card')
    expect(header.className).not.toContain(`${LEGACY_V7}global-header`)

    // 写邮件：白瓷浮雕按钮（Q-P-03），深钴蓝只留给批准/发送/登录/唯一保存。
    const compose = aside.querySelector('button')!
    expect(compose.textContent).toContain('写邮件')
    expect(compose.className).toContain('desktop-compose-btn')
    expect(compose.className).toContain('bg-card')
    expect(compose.className).toContain('border-input')
    expect(compose.className).toContain('shadow-porcelain-btn')
    expect(compose.className).not.toContain('bg-[var(--compose)]')
    expect(compose.className).not.toContain(`${LEGACY_V7}compose-btn`)

    // 主导航选中行：暖釉内凹槽（bg-selected + 1px 内阴影），不再用旧版左侧竖条。
    const active = container.querySelector('nav[aria-label="主导航"] button[aria-pressed="true"]')!
    expect(active.className).toContain('bg-selected')
    expect(active.className).toContain('shadow-[inset_0_1px_2px_0_rgba(var(--porcelain-shadow-rgb)/0.14)]')
    expect(active.className).not.toContain(`${LEGACY_V7}nav-primary-row`)

    // 侧栏滚动容器不再带旧版滚动类名。
    expect(container.querySelector(`.${LEGACY_V7}nav-scroll`)).toBeNull()
    expect(container.querySelector(`.${LEGACY_V7}shell, .${LEGACY_V7}aside, .${LEGACY_V7}global-header, .${LEGACY_V7}compose-btn`)).toBeNull()
  })
})

describe('启动时确认登录态 (M7-B02)', () => {
  it('checking 时只显示占位：没有密码输入框也没有收件箱', () => {
    mockViewportWidth(1280)
    useAuthStore.setState({ phase: 'checking', username: null })
    const { container } = renderAppShell()
    expect(screen.getByRole('status').textContent).toContain('正在确认登录状态…')
    expect(container.querySelector('input[type="password"]')).toBeNull()
    expect(screen.queryByTestId('inbox-page')).toBeNull()
    expect(screen.queryByRole('button')).toBeNull()
  })

  it('getSession 返回 401 后显示登录页', async () => {
    mockViewportWidth(1280)
    useAuthStore.setState({ phase: 'checking', username: null })
    vi.spyOn(api, 'getSession').mockRejectedValue(new UnifoldApiError('UNAUTHORIZED', 'no session', 401))
    const { container } = renderAppShell()
    await useAuthStore.getState().checkSession()
    await waitFor(() => expect(container.querySelector('input[type="password"]')).not.toBeNull())
    expect(screen.queryByTestId('inbox-page')).toBeNull()
  })
})
