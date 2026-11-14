// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { type UnifoldClient } from '@unifold/shared'
import { AtSign, Inbox, MailCheck, Shield } from 'lucide-react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { DeviceTools, MobileTabBar, type MobileTabItem } from './MobileShell'

const ITEMS: ReadonlyArray<MobileTabItem<'inbox' | 'approvals' | 'accounts' | 'security'>> = [
  { id: 'inbox', labelKey: 'nav.inbox', icon: Inbox },
  { id: 'approvals', labelKey: 'nav.approvals', icon: MailCheck },
  { id: 'accounts', labelKey: 'nav.accounts', icon: AtSign },
  { id: 'security', labelKey: 'nav.security', icon: Shield },
]

function makeClient(): UnifoldClient {
  return {
    getPreferences: vi.fn().mockResolvedValue({ locale: 'zh-CN' }),
    updatePreferences: vi.fn().mockResolvedValue({ locale: 'en-US' }),
  } as unknown as UnifoldClient
}

describe('MobileShell', () => {
  afterEach(() => {
    cleanup()
  })

  it('renders 4 bottom tabs, marks active with aria-current="page", and shows pending badge', () => {
    const onNavigate = vi.fn()
    render(<MobileTabBar items={ITEMS} view="inbox" onNavigate={onNavigate} pendingCount={2} />)

    const nav = screen.getByRole('navigation', { name: '主导航' })
    const buttons = nav.querySelectorAll('button')
    expect(buttons).toHaveLength(4)

    expect(screen.getByRole('button', { name: /收件箱/ }).getAttribute('aria-current')).toBe('page')
    expect(screen.getByRole('button', { name: /设置/ }).getAttribute('aria-current')).toBeNull()
    expect(screen.getByText('2')).toBeTruthy()

    fireEvent.click(screen.getByRole('button', { name: /待审批/ }))
    expect(onNavigate).toHaveBeenCalledWith('approvals')
  })

  it('hides pending badge when pendingCount is 0', () => {
    render(<MobileTabBar items={ITEMS} view="approvals" onNavigate={vi.fn()} pendingCount={0} />)
    expect(screen.queryByText('0')).toBeNull()
    expect(screen.getByRole('button', { name: /待审批/ }).getAttribute('aria-current')).toBe('page')
  })

  it('renders DeviceTools in settings layout with notification button when permission is default', () => {
    const client = makeClient()
    const requestPermission = vi.fn().mockResolvedValue('granted')
    const qc = new QueryClient()
    render(
      <QueryClientProvider client={qc}>
        <DeviceTools
          client={client}
          notifications={{ permission: 'default', requestPermission }}
          layout="settings"
        />
      </QueryClientProvider>,
    )

    const notifyBtn = screen.getByRole('button', { name: '开启新邮件通知' })
    fireEvent.click(notifyBtn)
    expect(requestPermission).toHaveBeenCalledTimes(1)
    expect(screen.getByLabelText('界面语言')).toBeTruthy()
  })

  it('settings 布局在不能安装、通知已授权时，卡片里除语言切换外没有可见的空格子', () => {
    const qc = new QueryClient()
    const { container } = render(
      <QueryClientProvider client={qc}>
        <DeviceTools
          client={makeClient()}
          notifications={{ permission: 'granted', requestPermission: vi.fn() }}
          layout="settings"
        />
      </QueryClientProvider>,
    )

    expect(screen.queryByRole('button', { name: '开启新邮件通知' })).toBeNull()
    const content = container.querySelector('.flex.flex-col.gap-3') as HTMLElement
    expect(content.className).toContain('py-4')
    const blocks = Array.from(content.children) as HTMLElement[]
    // 空格子必须带 empty:hidden（jsdom 不算样式，这里按类名核对）
    const visible = blocks.filter((el) => el.childElementCount > 0 || !el.className.includes('empty:hidden'))
    expect(visible).toHaveLength(1)
    expect(visible[0]?.contains(screen.getByLabelText('界面语言'))).toBe(true)
    for (const el of blocks) {
      if (el.className.includes('min-h-10')) expect(el.className).toContain('empty:hidden')
    }
  })
})
