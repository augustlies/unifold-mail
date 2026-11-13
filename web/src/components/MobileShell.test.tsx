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
})
