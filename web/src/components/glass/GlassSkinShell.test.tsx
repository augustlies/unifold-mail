// @vitest-environment jsdom
// GL-01 外壳接入守卫：glass 皮肤下 Glisse 玻璃只垫在顶部栏、侧栏、手机底栏、登录卡里面（第一个子节点、
// 不包裹也不替换控件），正文区挂实底钩子；白瓷与 Kiroween 下外壳里没有任何玻璃节点，控件一模一样。
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { UnifoldClient } from '@unifold/shared'
import { cleanup, render, screen, waitFor } from '@testing-library/react'
import { forwardRef, type HTMLAttributes } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { AppShell } from '../../App'
import { setLocalePreference } from '../../appI18n'
import { api, useAuthStore } from '../../auth'
import { LoginPage } from '../../pages/LoginPage'
import { MobileTabBar } from '../MobileShell'
import { Inbox, Shield } from 'lucide-react'

vi.mock('./glisseMaterial', () => ({
  default: forwardRef<HTMLDivElement, HTMLAttributes<HTMLDivElement>>(function Glass({ className, ...props }, ref) {
    return <div ref={ref} data-testid="glisse-glass" className={`lg-glass ${className ?? ''}`} {...props} />
  }),
}))
vi.mock('../../pages/InboxPage', () => ({ InboxPage: () => <div data-testid="inbox-page">InboxPage</div> }))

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

function renderShell() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return render(<QueryClientProvider client={qc}><AppShell /></QueryClientProvider>)
}

function renderLogin() {
  const fetch = vi.fn(async () => new Response(JSON.stringify({ data: null, error: null }), { status: 200 }))
  const client = new UnifoldClient({ fetch: fetch as typeof globalThis.fetch })
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return render(
    <QueryClientProvider client={qc}>
      <LoginPage client={client} phase="anonymous" totpTicket={null} beginTotp={vi.fn()} authenticate={vi.fn()} reset={vi.fn()} />
    </QueryClientProvider>,
  )
}

/** 外壳里可操作的控件（名字 + 角色），用来证明皮肤不增删控件。 */
function controls(root: HTMLElement): string[] {
  return [...root.querySelectorAll('button, a[href], input, select, textarea, [role="tab"], [role="menuitem"]')]
    .map((el) => `${el.tagName}:${el.getAttribute('aria-label') ?? el.textContent?.trim() ?? ''}`)
}

const GLASS_NODES = '[data-glass-layer], [data-testid="glass-backdrop"], .gl-decor, .lg-glass'

beforeEach(() => {
  setLocalePreference('zh-CN')
  useAuthStore.setState({ phase: 'authenticated', username: 'alice' })
  vi.spyOn(api, 'systemStatus').mockResolvedValue({
    status: 'ok', database: { status: 'ok', journal_mode: 'wal' }, alloc_mb: 10, sys_mb: 20, master_key_unbacked_up: false,
  })
  vi.spyOn(api, 'listApprovals').mockResolvedValue({ approvals: [] as never })
  vi.spyOn(api, 'getPreferences').mockResolvedValue({ locale: 'zh-CN', sidebar_order: { aggregate: [], accounts: [] } })
})

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  document.documentElement.removeAttribute('data-theme')
  window.history.replaceState(null, '', '/')
})

describe('glass 皮肤的外壳接入', () => {
  it('桌面：侧栏与顶部栏各垫一层玻璃（第一个子节点），外框透明钩子与正文实底钩子都在', async () => {
    mockViewportWidth(1280)
    document.documentElement.setAttribute('data-theme', 'glass')
    const { container } = renderShell()
    await waitFor(() => expect(screen.getByTestId('inbox-page')).toBeTruthy())
    const aside = container.querySelector('aside[data-chrome="sidebar"]')
    const header = container.querySelector('header[data-chrome="header"]')
    expect(aside?.firstElementChild?.getAttribute('data-glass-layer')).toBe('sidebar')
    expect(header?.firstElementChild?.getAttribute('data-glass-layer')).toBe('header')
    expect(container.querySelector('[data-chrome="frame"]')).not.toBeNull()
    const main = container.querySelector('main[data-surface="content"]')
    expect(main?.querySelector(GLASS_NODES)).toBeNull()
    // 环境背景是 App 根节点的子节点（glass.css 用 :has(> .gl-backdrop) 让根节点 isolation）。
    expect(screen.getByTestId('glass-backdrop').parentElement?.getAttribute('data-shell')).toBe('app')
    await waitFor(() => expect(screen.getAllByTestId('glisse-glass')).toHaveLength(2))
  })

  it('手机：底栏垫一层玻璃，导航按钮仍是原来的四个且可点', async () => {
    mockViewportWidth(390)
    document.documentElement.setAttribute('data-theme', 'glass')
    const { container } = renderShell()
    const tabbar = container.querySelector('[data-chrome="tabbar"]')
    expect(tabbar?.firstElementChild?.getAttribute('data-glass-layer')).toBe('tabbar')
    expect(tabbar?.querySelectorAll('nav button')).toHaveLength(4)
    expect(tabbar?.querySelector('[data-glass-layer] button')).toBeNull()
  })

  it('登录卡垫一层玻璃，表单控件不在玻璃层里；登录页有环境背景', () => {
    document.documentElement.setAttribute('data-theme', 'glass')
    const { container } = renderLogin()
    const card = container.querySelector('[data-chrome="login"]')
    expect(card?.firstElementChild?.getAttribute('data-glass-layer')).toBe('login')
    expect(card?.querySelector('[data-glass-layer] input, [data-glass-layer] button')).toBeNull()
    expect(card?.querySelectorAll('input').length).toBeGreaterThan(0)
    expect(screen.getByTestId('glass-backdrop').className).toContain('z-0')
  })
})

describe('白瓷与 Kiroween 皮肤不受影响', () => {
  it.each([['白瓷', null], ['Kiroween', 'kiroween']])('%s：桌面外壳没有任何玻璃节点，控件与 glass 皮肤一致', async (_name, skin) => {
    mockViewportWidth(1280)
    if (skin) document.documentElement.setAttribute('data-theme', skin)
    const plain = renderShell()
    await waitFor(() => expect(screen.getByTestId('inbox-page')).toBeTruthy())
    expect(plain.container.querySelector(GLASS_NODES)).toBeNull()
    const before = controls(plain.container)
    expect(before.length).toBeGreaterThan(3)
    plain.unmount()

    document.documentElement.setAttribute('data-theme', 'glass')
    const glass = renderShell()
    await waitFor(() => expect(screen.getByTestId('inbox-page')).toBeTruthy())
    expect(controls(glass.container)).toEqual(before)
  })

  it.each([['白瓷', null], ['Kiroween', 'kiroween']])('%s：登录页与手机底栏没有玻璃节点', (_name, skin) => {
    if (skin) document.documentElement.setAttribute('data-theme', skin)
    const login = renderLogin()
    expect(login.container.querySelector(GLASS_NODES)).toBeNull()
    login.unmount()
    const items = [{ id: 'inbox', labelKey: 'nav.inbox', icon: Inbox }, { id: 'security', labelKey: 'nav.security', icon: Shield }]
    const bar = render(<MobileTabBar items={items} view="inbox" onNavigate={vi.fn()} pendingCount={0} />)
    expect(bar.container.querySelector(GLASS_NODES)).toBeNull()
    expect(bar.container.querySelector('.porcelain-glass')).not.toBeNull()
  })
})
